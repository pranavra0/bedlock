import type { MapId } from '../../packages/content/maps/arena'
import { seededRandom } from '../../packages/shared/match/random'

/**
 * A large, dark outdoor space: sparse early reflections off distant terrain, then a long tail
 * whose highs die faster than its lows.
 */
export function spaceImpulse(context: BaseAudioContext, seconds = 3.4) {
  const rate = context.sampleRate
  const buffer = context.createBuffer(2, Math.ceil(rate * seconds), rate)
  for (let channel = 0; channel < 2; channel++) {
    const samples = buffer.getChannelData(channel)
    const random = seededRandom(0x53706163 + channel)
    const predelay = Math.floor(rate * 0.03)
    let lowpass = 0
    for (let i = predelay; i < samples.length; i++) {
      const t = (i - predelay) / rate
      const cutoff = 7000 * Math.exp(-t * 1.6) + 350
      lowpass += (random() * 2 - 1 - lowpass) * (1 - Math.exp(-2 * Math.PI * cutoff / rate))
      // The tail builds over the first ~120 ms rather than starting at full density.
      samples[i] = lowpass * Math.exp(-t * 2.1) * Math.min(1, t * 8 + 0.15)
    }
    for (let tap = 0; tap < 9; tap++) {
      const at = predelay + Math.floor(rate * (0.012 + random() * 0.14))
      samples[at] += (random() < 0.5 ? -1 : 1) * (0.5 - tap * 0.04)
    }
  }
  return buffer
}

/** Per-map wind. Gains are linear and deliberately quiet: the bed should be felt more than heard. */
export interface AtmospherePreset {
  wind: number
  /** The band the wind sits in between gusts, and how far a gust opens it. */
  windCenter: number
  gustCenter: number
  gustSeconds: readonly [min: number, max: number]
  hiss: number
}

export const atmospherePresets: Record<MapId, AtmospherePreset> = {
  dunes: { wind: 0.05, windCenter: 420, gustCenter: 1200, gustSeconds: [3, 9], hiss: 0.007 },
  sluice: { wind: 0.035, windCenter: 340, gustCenter: 800, gustSeconds: [5, 12], hiss: 0.003 },
}

/** Long enough that the wind's loop point is never noticed. */
function ambientNoise(context: BaseAudioContext) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 7.3), context.sampleRate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(0x57696e64)
  for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1
  return buffer
}

interface Gust { filter: BiquadFilterNode; gain: GainNode; next: number }

/**
 * Ambient wind only, no music or drone: two independently gusting bands panned apart, and sand hiss
 * that rides the strong gusts. Tension makes the gusts harder.
 */
export class Atmosphere {
  private readonly nodes: AudioNode[] = []
  private readonly sources: AudioScheduledSourceNode[] = []
  private readonly gusts: Gust[] = []
  private readonly hiss: GainNode
  private tension = 0
  private readonly random = seededRandom(0x41746d6f)

  constructor(private readonly context: AudioContext, output: AudioNode, private readonly preset: AtmospherePreset) {
    const at = context.currentTime
    const noise = ambientNoise(context)
    for (const side of [-0.65, 0.65]) {
      const source = this.track(context.createBufferSource())
      source.buffer = noise
      source.loop = true
      const filter = this.track(context.createBiquadFilter())
      filter.type = 'bandpass'
      filter.Q.value = 0.7
      filter.frequency.value = preset.windCenter
      const gain = this.track(context.createGain())
      gain.gain.value = 0.0001
      gain.gain.setTargetAtTime(preset.wind * 0.6, at, 2)
      const pan = this.track(context.createStereoPanner())
      pan.pan.value = side
      source.connect(filter).connect(gain).connect(pan).connect(output)
      source.start(at, this.random() * noise.duration)
      this.gusts.push({ filter, gain, next: at + this.random() * 3 })
    }
    const hissSource = this.track(context.createBufferSource())
    hissSource.buffer = noise
    hissSource.loop = true
    const hissFilter = this.track(context.createBiquadFilter())
    hissFilter.type = 'highpass'
    hissFilter.frequency.value = 4800
    this.hiss = this.track(context.createGain())
    this.hiss.gain.value = 0.0001
    hissSource.connect(hissFilter).connect(this.hiss).connect(output)
    hissSource.start(at, this.random() * noise.duration)
  }

  /** Per frame. `tension` 0 is calm, 1 is the Titan showdown. */
  update(tension: number) {
    const at = this.context.currentTime
    const { preset } = this
    this.tension = tension
    for (const gust of this.gusts) {
      if (at < gust.next) continue
      const length = this.between(preset.gustSeconds) * (1 - this.tension * 0.3)
      const strength = 0.35 + this.random() * 0.65
      const center = preset.windCenter + (preset.gustCenter - preset.windCenter) * strength
      gust.filter.frequency.setTargetAtTime(center, at, length * 0.3)
      gust.gain.gain.setTargetAtTime(preset.wind * (0.45 + strength * (0.75 + this.tension * 0.4)), at, length * 0.3)
      if (strength > 0.6) {
        this.hiss.gain.setTargetAtTime(preset.hiss * strength, at, length * 0.25)
        this.hiss.gain.setTargetAtTime(0.0001, at + length * 0.6, length * 0.3)
      }
      gust.next = at + length
    }
  }

  stop() {
    for (const source of this.sources) source.stop()
    for (const node of this.nodes) node.disconnect()
  }

  private between([min, max]: readonly [number, number]) { return min + this.random() * (max - min) }

  private track<T extends AudioNode>(node: T) {
    this.nodes.push(node)
    if (node instanceof AudioScheduledSourceNode) this.sources.push(node)
    return node
  }
}
