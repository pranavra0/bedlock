import { seededRandom } from '../../packages/shared/match/random'

type Resonance = readonly [frequency: number, gain: number, decay: number]
interface Recipe {
  length: number
  gain: number
  noise: readonly [gain: number, decay: number, smoothing: number]
  resonances: readonly Resonance[]
}

export const impactSamples = {
  hit: {
    length: 0.064, gain: 0.25, noise: [1.35, 120, 0.38],
    resonances: [[990, 0.22, 70], [1718, 0.15, 100]],
  },
  critical: {
    length: 0.13, gain: 0.28, noise: [1.3, 115, 0.68],
    resonances: [[1368, 0.36, 35], [2219, 0.35, 38], [3781, 0.22, 61]],
  },
  kill: {
    length: 0.21, gain: 0.37, noise: [1.75, 63, 0.24],
    resonances: [[161, 0.77, 26], [348, 0.49, 33], [1049, 0.24, 48], [1786, 0.34, 37]],
  },
  criticalKill: {
    length: 0.23, gain: 0.38, noise: [1.65, 65, 0.63],
    resonances: [[145, 0.72, 23], [301, 0.34, 29], [1574, 0.36, 36], [2558, 0.30, 34], [4074, 0.19, 53]],
  },
  light: {
    length: 0.14, gain: 0.65, noise: [2.3, 75, 0.45],
    resonances: [[196, 0.59, 48], [662, 0.43, 56], [1909, 0.33, 51], [3198, 0.23, 65]],
  },
  heavy: {
    length: 0.23, gain: 0.88, noise: [3.2, 53, 0.22],
    resonances: [[89, 0.84, 25], [178, 0.71, 32], [421, 0.38, 51], [1464, 0.41, 56], [2797, 0.23, 63]],
  },
  parry: {
    length: 0.21, gain: 0.76, noise: [1.9, 78, 0.66],
    resonances: [[209, 0.52, 45], [1317, 0.64, 35], [2154, 0.52, 29], [3128, 0.27, 50], [4776, 0.18, 60]],
  },
  deflection: {
    length: 0.135, gain: 0.58, noise: [2.2, 93, 0.57],
    resonances: [[268, 0.54, 49], [1629, 0.52, 44], [2686, 0.41, 48], [4262, 0.19, 66]],
  },
} as const satisfies Record<string, Recipe>

export type ImpactSample = keyof typeof impactSamples

export function impactSample(context: AudioContext, kind: ImpactSample) {
  const { length, noise, resonances } = impactSamples[kind]
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * length), context.sampleRate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(0x426564)
  const [noiseGain, noiseDecay, smoothing] = noise
  let filtered = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / context.sampleRate
    const noiseValue = random() * 2 - 1
    filtered += (noiseValue - filtered) * smoothing
    const strike = (filtered * 0.75 + noiseValue * 0.25) * noiseGain * Math.exp(-t * noiseDecay)
    let signal = strike
    for (const [frequency, gain, decay] of resonances) {
      // A short initial pitch drop gives each inharmonic mode a struck attack.
      const phase = 2 * Math.PI * frequency * (t + 0.0005 * (1 - Math.exp(-t * 130)))
      signal += Math.sin(phase) * gain * Math.exp(-t * decay)
    }
    const envelope = Math.min(1, t * 2400, (length - t) * 115)
    samples[i] = Math.tanh(signal) * envelope
  }
  return buffer
}
