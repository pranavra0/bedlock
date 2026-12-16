import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { Ability } from '../../packages/content/abilities/pilot'
import type { LootContents, ProgressEvent } from '../../packages/shared/match/ffa'
import { seededRandom } from '../../packages/shared/match/random'
import { dot, length, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { EventPhase } from './connection'
import { explosionPresets, type ExplosionKind } from './explosion-presets'
import { confirmationKind, impactFeedback, type ConfirmationKind, type Hit } from './impact-feedback'
import { rewardSample, rewardSamples, type RewardSample } from './reward-audio'
import { spaceImpulse } from './atmosphere'
import { dropImpact, renderCinematic, type CinematicSounds } from './cinematic-audio'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'

/**
 * Recorded cues in public/sfx. The anime combat set (everything but footsteps and the orbital pair) is built from
 * Sound Effect Lab recordings by scripts/audio/build-anime-sfx.py.
 */
const cues = ['footstep', 'footstep-2', 'footstep-3', 'footstep-4', 'orbital-blast', 'orbital-theme',
  'swing-light', 'swing-heavy', 'hit-light', 'hit-heavy', 'parry', 'stun', 'guard', 'deflect', 'lunge', 'dash', 'whiff',
  'charge', 'commit', 'feint', 'open', 'tech', 'hang', 'spike', 'knockdown',
  'confirm-hit', 'confirm-critical', 'confirm-kill', 'confirm-critical-kill',
  'gun-pistol', 'gun-smg', 'gun-shotgun', 'gun-sniper', 'gun-launcher', 'reload-start', 'reload-end',
  'blast', 'blast-small', 'death', 'land', 'airshot',
  'railgun-charge', 'railgun-fire', 'railgun-impact', 'magnet', 'twister', 'wheel', 'wheel-ram', 'goose', 'goose-squawk', 'boombox', 'meteor', 'meteor-blast', 'boing', 'boing-big',
  'crack', 'crumble', 'prism-arrival', 'prism-break', 'supply', 'bounty',
  'pickup-patch', 'pickup-weapon', 'pickup-ability', 'pickup-armor'] as const
/** Footsteps rotate through recorded variants so a run never repeats the same step. */
const footsteps = ['footstep', 'footstep-2', 'footstep-3', 'footstep-4'] as const satisfies readonly Cue[]
type Cue = typeof cues[number]
type Tone = readonly [wave: OscillatorType, from: number, to: number, length: number, delay?: number, wobble?: number]
// The gunbot's own voice: deploys chirp up, recalls chirp down, and a destroyed drone sputters out.
const droneTones: Record<string, readonly Tone[]> = {
  deploy: [['square', 660, 1320, 0.09], ['sine', 1320, 1760, 0.06, 0.07]],
  recall: [['square', 1100, 620, 0.09]],
  dock: [['triangle', 880, 880, 0.05], ['sine', 1320, 1320, 0.07, 0.05]],
  destroyed: [['sawtooth', 520, 90, 0.45, 0, 18], ['triangle', 300, 60, 0.35, 0.05]],
  reboot: [['sine', 440, 880, 0.18], ['sine', 880, 1175, 0.12, 0.18]],
}

/** A recorded one-shot and its level. */
interface Shot { cue: Cue; volume: number }
type Attack = Extract<CombatEvent, { type: 'telegraph' }>['attack']
/** Every read in a fight has its own recorded voice: the heavy's charge, the commit glint, the kabuki KAAH of a whiffed parry. */
const telegraphs: Partial<Record<Attack, Shot>> = {
  heavy: { cue: 'charge', volume: 0.3 },
  commit: { cue: 'commit', volume: 0.3 },
  guard: { cue: 'guard', volume: 0.34 },
  feint: { cue: 'feint', volume: 0.3 },
  whiff: { cue: 'whiff', volume: 0.32 },
  tech: { cue: 'tech', volume: 0.26 },
  open: { cue: 'open', volume: 0.42 },
  hang: { cue: 'hang', volume: 0.24 },
  spike: { cue: 'spike', volume: 0.5 },
  knockdown: { cue: 'knockdown', volume: 0.46 },
}
/** The shooter's confirmation for each kind of hit, heard dry and up front. */
const confirmations: Record<ConfirmationKind, Shot> = {
  hit: { cue: 'confirm-hit', volume: 0.2 },
  critical: { cue: 'confirm-critical', volume: 0.3 },
  kill: { cue: 'confirm-kill', volume: 0.42 },
  criticalKill: { cue: 'confirm-critical-kill', volume: 0.46 },
}
/** Blade contact, heard in the world. */
type Contact = 'hit-light' | 'hit-heavy' | 'parry' | 'deflect'
const contacts: Record<Contact, number> = { 'hit-light': 0.5, 'hit-heavy': 0.72, parry: 0.8, deflect: 0.46 }
const gunshots: Record<PilotWeapon, Shot> = {
  pistol: { cue: 'gun-pistol', volume: 0.3 },
  smg: { cue: 'gun-smg', volume: 0.22 },
  shotgun: { cue: 'gun-shotgun', volume: 0.4 },
  sniper: { cue: 'gun-sniper', volume: 0.42 },
  launcher: { cue: 'gun-launcher', volume: 0.38 },
}
const abilityCasts: Record<Ability, Shot> = {
  firebird: { cue: 'meteor-blast', volume: 0.72 },
  frostbite: { cue: 'swing-heavy', volume: 0.43 },
  railgun: { cue: 'railgun-charge', volume: 0.57 },
  magnet: { cue: 'magnet', volume: 0.38 },
  twister: { cue: 'twister', volume: 0.4 },
  wheel: { cue: 'wheel', volume: 0.36 },
  goose: { cue: 'goose', volume: 0.5 },
  boombox: { cue: 'boombox', volume: 0.36 },
  meteor: { cue: 'meteor', volume: 0.36 },
  dodgeball: { cue: 'swing-heavy', volume: 0.32 },
  'spike-ball': { cue: 'swing-heavy', volume: 0.25 },
}
/** Ability-specific layers that play alongside any explosion preset. */
const abilityImpacts: Partial<Record<Ability, Shot>> = {
  firebird: { cue: 'wheel-ram', volume: 0.46 },
  frostbite: { cue: 'crack', volume: 0.56 },
  railgun: { cue: 'railgun-impact', volume: 0.78 },
  wheel: { cue: 'wheel-ram', volume: 0.55 },
  goose: { cue: 'goose-squawk', volume: 0.78 },
  dodgeball: { cue: 'boing-big', volume: 0.45 },
  'spike-ball': { cue: 'hit-heavy', volume: 0.7 },
  twister: { cue: 'blast-small', volume: 0.3 },
  boombox: { cue: 'blast-small', volume: 0.3 },
}
/** Filtered-noise one-shots: a band sweep from one center to another. */
interface Sweep { from: number; to: number; length: number; q: number; volume: number; attack?: number; kind?: BiquadFilterType }
const sweeps = {
  frost: { from: 3200, to: 460, length: 0.42, q: 2.4, volume: 0.35, attack: 0.025 },
  thaw: { from: 920, to: 3900, length: 0.2, q: 7, volume: 0.18 },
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
const rocketVoiceLimit = 2
/** How much sub sits under each weapon's report, and how far its distant echo carries. */
const weaponWeight: Record<PilotWeapon, number> = { pistol: 0.35, smg: 0.25, shotgun: 0.9, sniper: 0.8, launcher: 0.7 }

/** Where a sound sits: level and pan, a distance lowpass, and its send into the shared space. */
interface Placement { gain: number; pan: number; cutoff: number; send: number }
const here: Placement = { gain: 1, pan: 0, cutoff: 20000, send: 0.12 }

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

/** The recorded blast for an explosion preset. The bullet puff and the orbital blasts keep their synth. */
function explosionCue(kind: ExplosionKind, priority: number): Cue | undefined {
  if (kind === 'ballistic' || kind === 'orbital' || kind === 'orbitalRing' || kind === 'goose') return
  if (kind === 'meteor' || kind === 'meteorSmall' || kind === 'meteorLarge' || kind === 'meteorGiant') return 'meteor-blast'
  if (kind === 'meteorRim') return
  if (kind === 'collapse' || kind === 'collapseGround' || kind === 'baffle') return 'crumble'
  return priority >= 3 ? 'blast' : 'blast-small'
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
  private pendingConfirmation?: ConfirmationKind
  private confirmationVoice?: { kind: ConfirmationKind; source: AudioBufferSourceNode; gain: GainNode }
  private contactVoices = 0
  private lastContact?: { owner: string; cue: Contact; at: number }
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

  resume(samples?: readonly Cue[]) {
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
      if (!samples) for (const kind of rewardSamples) this.rewards.set(kind, rewardSample(context, kind))
      for (const cue of samples ?? cues) {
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

  queueConfirmation(event: Pick<Hit, 'killed' | 'headshot' | 'melee'>) {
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
    const shot = this.voice(context, confirmations[kind].cue, confirmations[kind].volume)
    if (!shot) return
    const voice = this.confirmationVoice = { kind, ...shot }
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

  /** A recorded voice with a touch of pitch variation, so repeats never sound copy-pasted. */
  private voice(context: AudioContext, cue: Cue, volume: number, jitter = 0.04) {
    const buffer = this.sounds.get(cue)
    if (!buffer) return
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    source.playbackRate.value = 1 - jitter + Math.random() * jitter * 2
    gain.gain.value = volume
    source.connect(gain)
    return { source, gain }
  }

  private contactSound(cue: Contact, owner: string, point: Vec3, listener: Vec3, facing: Vec3, rate = 1) {
    const context = this.context
    if (!context || context.state !== 'running' || this.contactVoices >= 3) return
    const at = context.currentTime
    const last = this.lastContact
    if (last?.owner === owner && last.cue === cue && at - last.at < 0.045) return
    const placement = this.place(point, listener, facing, cue === 'parry' ? 90 : 60, 0.12)
    if (!placement) return
    const voice = this.voice(context, cue, contacts[cue])
    if (!voice) return
    this.lastContact = { owner, cue, at }
    const { source, gain } = voice
    source.playbackRate.value *= rate
    // Big contact cuts through the duck it causes.
    const { input, release } = this.route(placement, 1, cue === 'parry' || cue === 'hit-heavy' ? this.front : this.mix)
    gain.connect(input)
    this.contactVoices++
    source.onended = () => {
      this.contactVoices--
      source.disconnect()
      gain.disconnect()
      release()
    }
    source.start()
    // Heavy contact gets a sub thump under the recording.
    if (cue === 'hit-heavy' || cue === 'parry') this.layer('thump', placement, 0.16, rate, this.front)
  }

  /** Pulls the world down under a close, big moment. */
  private punch(point: Vec3, listener: Vec3, depth: number, hold: number) {
    const near = 1 - Math.min(1, length(minus(point, listener)) / 30)
    if (near > 0) this.duck(1 - (1 - depth) * near, hold)
  }

  infiltration(kind: 'step' | 'shot' | 'alarm' | 'blast', point: Vec3, listener: Vec3, facing: Vec3, muffled: boolean) {
    if (kind === 'alarm') {
      this.playTones([['triangle', 740, 920, .11], ['triangle', 920, 740, .17, .13]],
        point, listener, facing, muffled ? .14 : .28, 28, 0)
      return
    }
    const cue = kind === 'step' ? footsteps[this.step = (this.step + 1) % footsteps.length]
      : kind === 'shot' ? 'gun-smg' : 'blast-small'
    this.play(cue, point, listener, facing, (kind === 'step' ? .46 : .57) * (muffled ? .47 : 1), 1, {
      range: kind === 'blast' ? 40 : 26, jitter: kind === 'step' ? .07 : .02, cutoff: muffled ? 980 : 20000,
    })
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
        const { cue, volume } = gunshots[event.weapon]
        this.play(cue, point, listener, facing, volume, 1, { range: 110, jitter: event.weapon === 'smg' ? 0.06 : 0.03 })
        this.shotWeight(event.weapon, point, listener, facing)
        break
      }
      case 'reload':
        this.play(event.phase === 'start' ? 'reload-start' : 'reload-end', point, listener, facing, 0.3, 1, { range: 40 })
        break
      case 'melee': {
        const charge = event.charge ?? 0
        this.play(event.heavy ? 'swing-heavy' : 'swing-light', point, listener, facing, event.heavy ? 0.4 + charge * 0.16 : 0.32,
          1 - charge * 0.16, { range: 60, jitter: 0.06 })
        if (charge > 0.45) this.punch(point, listener, charge * 0.21, 0.1)
        break
      }
      case 'lunge': this.play('lunge', point, listener, facing, 0.36, 1, { range: 60, jitter: 0.04 }); break
      case 'drone': this.playTones(droneTones[event.phase] ?? [], point, listener, facing, 0.3, 60, 0.005); break
      case 'parry':
        if (length(minus(point, listener)) < 20) this.duckJet()
        this.contactSound('parry', owner, point, listener, facing)
        this.punch(point, listener, 0.2, 0.12)
        break
      case 'dash':
        if (event.volley) this.playTones([['sawtooth', 330, 54, 0.32], ['sine', 1760, 440, 0.42, 0.04]],
          point, listener, facing, 0.4, 110, 0.008, 2800)
        this.dash(point, listener, facing)
        break
      case 'tether':
        if (event.phase === 'hook') {
          this.play('lunge', point, listener, facing, 0.34, 1.35, { range: 55 })
          this.play('land', event.to, listener, facing, 0.20, 1.72, { range: 45 })
        } else if (event.phase === 'slingshot') this.play('dash', point, listener, facing, 0.36, 1.4, { range: 62 })
        break
      case 'maneuver':
        this.play(event.kind === 'slide' ? 'lunge' : 'land', point, listener, facing,
          event.kind === 'slide' ? 0.16 : 0.28, event.kind === 'slide' ? 0.72 : 1.32, { range: 42, jitter: 0.09 })
        break
      case 'launch': this.dash(point, listener, facing); break
      case 'traverse': this.traverse(event.kind, point, listener, facing); break
      case 'hit':
        if (event.melee) {
          const heavy = event.heavy
          this.contactSound(heavy ? 'hit-heavy' : 'hit-light', owner, point, listener, facing, 1)
          if (heavy && length(minus(point, listener)) < 18) {
            this.duckJet()
            this.punch(point, listener, 0.34, 0.12)
          }
        }
        break
      case 'footstep': {
        const step = footsteps[this.step = (this.step + 1 + Math.floor(Math.random() * 2)) % footsteps.length]
        this.play(step, point, listener, facing, event.heavy ? 0.4 : 0.17, (event.heavy ? 0.62 : 1) * (0.95 + Math.random() * 0.1))
        break
      }
      case 'land':
        this.play('land', point, listener, facing, 0.3, 1, { range: 40, jitter: 0.05 })
        break
      case 'area':
        if (!event.authoritative) this.play('blast-small', point, listener, facing, 0.3, 1, { range: 90 })
        break
      case 'death':
        this.play('death', point, listener, facing, 0.42, 1, { range: 120 })
        break
      case 'telegraph': {
        const read = telegraphs[event.attack]
        if (read) this.play(read.cue, point, listener, facing, read.volume, 1, { range: 65, jitter: 0.03 })
        else this.sweep(sweeps.ready, point, listener, facing)
        break
      }
      case 'impact':
        if (event.deflection?.returned) {
          if (length(minus(point, listener)) < 20) this.duckJet()
          this.contactSound('parry', owner, point, listener, facing, 1.12)
        } else if (event.deflection) this.contactSound('deflect', owner, point, listener, facing)
        break
      case 'ability': this.playAbility(event, listener, facing); break
    }
  }

  private playAbility(event: Extract<CombatEvent, { type: 'ability' }>, listener: Vec3, facing: Vec3) {
    const { ability, cue, point } = event
    if (cue === 'collect') return
    if (ability === 'frostbite') {
      if (cue === 'cast') this.sweep(sweeps.frost, point, listener, facing, 100)
      if (cue === 'recover') {
        this.play('crack', point, listener, facing, 0.68, 1.38, { range: 85, jitter: 0.09 })
        this.sweep(sweeps.thaw, point, listener, facing, 55)
        return
      }
    }
    if (cue === 'bounce') {
      this.play('boing', point, listener, facing, 0.42, 1, { range: 76, jitter: 0.08 })
      return
    }
    if (cue === 'impact') {
      const impact = abilityImpacts[ability]
      if (impact) this.play(impact.cue, point, listener, facing, impact.volume, 1, {
        range: 110, falloff: 0.08, jitter: 0.05, bus: ability === 'goose' || ability === 'railgun' ? this.front : this.mix,
      })
      return
    }
    if (cue === 'fire' && ability === 'railgun') {
      this.play('railgun-fire', point, listener, facing, 0.76, 1, { range: 160, falloff: 0.045, bus: this.front })
      return
    }
    const cast = abilityCasts[ability]
    // Each Boombox shout is louder than the last.
    const loud = ability === 'boombox' ? Math.min(1.6, 0.6 + 0.4 * (event.duration ?? 1)) : 1
    this.play(cast.cue, point, listener, facing, cast.volume * loud, 1, { range: 90, falloff: 0.08, jitter: 0.03 })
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

  /** A rocket that met an airborne pilot directly: a home-run crack, for the shooter. */
  airshot() {
    const context = this.context
    if (!context || context.state !== 'running') return
    const voice = this.voice(context, 'airshot', 0.5, 0.02)
    if (!voice) return
    const { input, release } = this.route(here, 1, this.front)
    voice.gain.connect(input)
    voice.source.onended = () => { voice.source.disconnect(); voice.gain.disconnect(); release() }
    voice.source.start()
    this.duck(0.6, 0.12)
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

  /** Map infrastructure: a metal ting on a rail catch, a bright SHUN through boosters and rings, a boing off pads. */
  private traverse(kind: Extract<CombatEvent, { type: 'traverse' }>['kind'], point: Vec3, listener: Vec3, facing: Vec3) {
    switch (kind) {
      case 'rail':
        this.play('land', point, listener, facing, 0.22, 1.3, { range: 40, jitter: 0.05 })
        this.playTones([['triangle', 1760, 1660, 0.12], ['sine', 2640, 2500, 0.08, 0.01]], point, listener, facing, 0.12, 50, 0.004)
        break
      case 'hop': this.play('dash', point, listener, facing, 0.2, 0.85, { range: 50, jitter: 0.05 }); break
      case 'boost': case 'ring': this.play('dash', point, listener, facing, 0.32, 1.25, { range: 60, jitter: 0.04 }); break
      case 'launch': this.play('boing', point, listener, facing, 0.4, 1, { range: 70, jitter: 0.04 }); break
      case 'cannon': this.play('boing-big', point, listener, facing, 0.5, 0.9, { range: 120 }); break
      case 'leave': case 'stream': break
    }
  }

  /** A short burst: the anime SHUN. */
  private dash(point: Vec3, listener: Vec3, facing: Vec3) {
    this.play('dash', point, listener, facing, 0.3, 1, { range: 60, jitter: 0.05 })
  }

  private duckJet() { this.duckUntil = (this.context?.currentTime ?? 0) + 0.11 }

  /**
   * The local jetpack loop: ignition swell, a sustained roar that opens with thrust,
   * a clipped cutoff on release, and a sputter when the tank is nearly dry. Silent when dead or in menus.
   */
  jet(state: { boosting: boolean; fuel: number; alive: boolean; load: number }) {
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
      voice.gain.gain.setTargetAtTime((0.12 + state.load * 0.1) * sputter * duck, at, 0.03)
      voice.filter.frequency.setTargetAtTime((low ? 650 : 750 + state.load * 650) + sputter * 250, at, 0.06)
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
    voice.gain.gain.setTargetAtTime(rush.gain * amount * amount * buffet * (1 + gaining * 0.35) * (at < this.duckUntil ? 0.55 : 1), at, 0.18)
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
  rocketLoops(rockets: readonly { id: string; position: Vec3; velocity?: Vec3; ability?: string }[], listener: Vec3, facing: Vec3) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const nearest = rockets.map(rocket => {
      const offset = minus(rocket.position, listener)
      const distance = length(offset)
      const closing = rocket.velocity ? -dot(rocket.velocity, unit(offset)) : 0
      const score = distance / (1 + Math.max(0, closing) * 0.075)
      return { rocket, distance, closing, score }
    }).filter(({ distance, closing }) => distance < 70 && (closing > 1 || distance < 10))
      .sort((a, b) => a.score - b.score).slice(0, rocketVoiceLimit)
    const keep = new Set(nearest.map(({ rocket }) => rocket.id))
    for (const [id, voice] of this.rockets) {
      if (keep.has(id)) continue
      voice.gain.gain.setTargetAtTime(0.0001, context.currentTime, 0.03)
      voice.source.stop(context.currentTime + 0.15)
      this.rockets.delete(id)
    }
    const at = context.currentTime
    for (const { rocket, distance, closing } of nearest) {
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
      const pitch = rocket.ability ? 780 : 1400
      voice.filter.frequency.setTargetAtTime(pitch * Math.pow(2, Math.max(-1, Math.min(1, closing / 60))), at, 0.05)
      voice.gain.gain.setTargetAtTime((closing > 1 ? 0.26 : 0.08) / (1 + distance * 0.12), at, 0.04)
      voice.pan.pan.setTargetAtTime(dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15), at, 0.04)
    }
  }

  /** A breakable cracking. When it falls, the collapse explosion carries the sound. */
  fracture(point: Vec3, listener: Vec3, facing: Vec3, fallen: boolean) {
    if (!fallen) this.play('crack', point, listener, facing, 0.42, 1, { range: 145, falloff: 0.06, jitter: 0.06 })
  }

  salvage(point: Vec3, listener: Vec3, facing: Vec3, docked: boolean) {
    if (docked) this.play('blast-small', point, listener, facing, 0.47, 0.8, { range: 120 })
    this.playTones(docked ? [['triangle', 156, 75, 0.62], ['sine', 79, 36, 0.83]]
      : [['triangle', 132, 207, 1.3], ['sine', 228, 348, 0.52, 0.24]], point, listener, facing, 0.37, 120)
  }

  /**
   * The first beam of a barrage coming down: the arena drops out to near silence under a sub drop, a reversed
   * boom sucks in toward the beam, and a dead beat of silence lands on the blast. Heard everywhere.
   */
  meteorWarning(point: Vec3, listener: Vec3, impactIn: number) {
    this.duck(0.35, impactIn)
    this.play('meteor', point, listener, { x: 0, y: 0, z: 1 }, 0.6, impactIn > 5 ? 0.65 : 0.9)
  }

  /** One falling meteor's whistle, placed at its landing point. Bigger rocks sound lower and carry farther. */
  meteorFall(point: Vec3, listener: Vec3, size: 'small' | 'large' | 'giant') {
    const tuning = { small: [0.22, 1.25, 70], large: [0.36, 0.95, 120], giant: [0.6, 0.7, 400] }[size]
    this.play('meteor', point, listener, { x: 0, y: 0, z: 1 }, tuning[0], tuning[1], { range: tuning[2], jitter: 0.08 })
  }

  singularity(point: Vec3, listener: Vec3, facing: Vec3) {
    const arena = { range: 600, falloff: 0.008 }
    this.play('prism-arrival', point, listener, facing, 0.65, 0.56, arena)
    this.play('twister', point, listener, facing, 0.55, 0.62, arena)
  }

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


  /** The Prism breaking: glass and a SHAKIIN for the whole arena. */
  prismBreak(point: Vec3, listener: Vec3, facing: Vec3, own: boolean) {
    this.play('prism-break', point, listener, facing, own ? 0.55 : 0.4, 1, { range: 400, falloff: 0.02 })
  }

  /** The Prism entering the arena. */
  gong(listener: Vec3, facing: Vec3, fall: boolean) {
    const root = fall ? 73 : 110
    const tones: Tone[] = [1, 1.014, 1.52, 2.37, 3.61, 5.87, 8.4].map((ratio, i) =>
      [i === 0 ? 'triangle' : 'sine', root * ratio * 1.08, root * ratio, 4 / (1 + i * 0.45), 0, 0.012])
    this.playTones(tones, listener, listener, facing, 0.42, 400, 0.008)
  }

  prismArrival(point: Vec3, listener: Vec3, facing: Vec3) {
    this.play('prism-arrival', point, listener, facing, 0.36, 1, { range: 400, falloff: 0.02 })
  }

  toyCue(cue: 'twinkle' | 'clink' | 'peace' | 'hairFlip' | 'beckon' | 'salute', point: Vec3, listener: Vec3, facing: Vec3) {
    const tones: Record<typeof cue, readonly Tone[]> = {
      twinkle: [['triangle', 880, 1047, 0.16], ['sine', 1568, 1568, 0.28, 0.06], ['sine', 2093, 1976, 0.32, 0.12]],
      clink: [['triangle', 1540, 1320, 0.045], ['sine', 2610, 2360, 0.065]],
      peace: [['sine', 630, 850, 0.11], ['triangle', 1040, 1270, 0.11, 0.095]],
      hairFlip: [['triangle', 420, 780, 0.19], ['sine', 890, 630, 0.16, 0.13]],
      beckon: [['sine', 560, 850, 0.15], ['sine', 800, 620, 0.18, 0.16]],
      salute: [['triangle', 560, 560, 0.09], ['triangle', 750, 750, 0.18, 0.105]],
    }
    this.playTones(tones[cue], point, listener, facing, cue === 'clink' ? 0.13 : 0.34,
      cue === 'twinkle' ? 180 : cue === 'clink' ? 26 : 45, 0.006)
  }

  ambulance(point: Vec3, listener: Vec3, facing: Vec3) {
    this.playTones([['triangle', 520, 910, .38], ['triangle', 910, 520, .42, .38],
      ['sine', 520, 910, .38, .8], ['sine', 910, 520, .42, 1.18]], point, listener, facing, .19, 95, .035)
  }

  progression(event: ProgressEvent, listener: Vec3, facing: Vec3) {
    switch (event.type) {
      case 'objective':
        this.playTones([['triangle', 660, 660, .14], ['triangle', 990, 990, .28, .11]], listener, listener, facing, .32, 500, .01)
        break
      case 'legendary':
        this.playTones([['triangle', 155, 55, 1.2], ['sine', 440, 440, 1], ['sine', 659, 659, 1, 0.14],
          ['triangle', 880, 880, 1.1, 0.28], ['sine', 1318, 1320, 1.4, 0.42]], listener, listener, facing, 0.5, 500, 0.01)
        break
      case 'fieldEvent': this.play('supply', event.position, listener, facing, event.warning ? 0.32 : 0.52, 0.85,
        { range: 500, falloff: 0.005 }); break
      case 'pickup':
        if (event.kind === 'relic') this.playTones([['sine', 880, 880, 0.5], ['sine', 1320, 1320, 0.7, 0.1]],
          listener, listener, facing, 0.36, 90, 0.005)
        else if (event.kind === 'rig') {
          this.playTones([['square', 190, 88, 0.105], ['triangle', 390, 980, 0.15, 0.035],
            ['sine', 760, 1240, 0.11, 0.105]], event.position, listener, facing, 0.48, 110, 0.006, 4800)
        } else this.pickup(event.kind === 'allPatch' ? 'patch' : event.kind, event.kind === 'patch' && event.down)
        break
      case 'steal': this.pickup('patch'); break
      case 'bounty': this.play('bounty', event.position, listener, facing, 0.4, 1, { range: 260, falloff: 0.02 }); break
    }
  }

  /** Things landing in the pilot's hands. Patches in quick succession climb slightly; a down-patch lands low. */
  private pickup(kind: LootContents['kind'], down = false) {
    const context = this.context
    if (!context || context.state !== 'running') return
    let cue: Cue = 'pickup-armor', volume = 0.3, rate = 1
    switch (kind) {
      case 'patch': {
        const at = context.currentTime
        const streak = this.chipStreak = { count: at - this.chipStreak.at < 0.6 ? this.chipStreak.count + 1 : 0, at }
        cue = 'pickup-patch'
        volume = 0.26
        rate = down ? 0.62 : 1 + Math.min(streak.count, 6) * 0.03
        break
      }
      case 'weapon': cue = 'pickup-weapon'; volume = 0.38; break
      case 'ability': cue = 'pickup-ability'; volume = 0.3; break
      default: rate = kind === 'armor' ? 0.9 : 1
    }
    const voice = this.voice(context, cue, volume, 0.02)
    if (!voice) return
    voice.source.playbackRate.value *= rate
    const { input, release } = this.route(here, 1)
    voice.gain.connect(input)
    voice.source.onended = () => { voice.source.disconnect(); voice.gain.disconnect(); release() }
    voice.source.start()
  }

  explosion(kind: ExplosionKind, point: Vec3, listener: Vec3, facing: Vec3, seed: number) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const { sound, pitch, priority } = explosionPresets[kind]
    const distance = length(minus(point, listener))
    const range = priority >= 6 ? 360 : priority >= 5 ? 140 : 38 + sound * 54
    const placement = this.place(point, listener, facing, range, priority >= 5 ? 0.05 : 0.12)
    if (!placement || this.blastVoices >= 8 + priority * 2) return
    const recorded = explosionCue(kind, priority)
    const source = context.createBufferSource()
    const buffer = recorded && this.sounds.get(recorded)
    source.buffer = buffer || (this.blastSample ??= explosionSample(context))
    // Recordings already sit at their size; the synth is pitched by the preset.
    source.playbackRate.value = (buffer ? Math.max(0.8, Math.min(1.1, pitch + 0.25)) : pitch) * (0.93 + (seed % 257) / 256 * 0.14)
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

  private play(cue: Cue, point: Vec3, listener: Vec3, facing: Vec3, volume: number, rate = 1,
    { range = 85, falloff = 0.15, jitter = 0, bus = this.mix, cutoff = 20000 }:
    { range?: number; falloff?: number; jitter?: number; bus?: GainNode; cutoff?: number } = {}) {
    const context = this.context
    const buffer = this.sounds.get(cue)
    if (!context || context.state !== 'running' || !buffer) return
    const placement = this.place(point, listener, facing, range, falloff)
    if (!placement) return
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate * (1 - jitter + Math.random() * jitter * 2)
    const { input, release } = this.route(placement, volume, bus, cutoff)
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
