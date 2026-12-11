import { seededRandom } from '../../packages/shared/match/random'

/** Synthesized weight layers, built once per context: the sub thump under big hits and the distant gun report. */
export const rewardSamples = ['thump', 'report'] as const
export type RewardSample = typeof rewardSamples[number]

const lengths: Record<RewardSample, number> = { thump: 0.18, report: 1.1 }

const coefficient = (frequency: number, rate: number) => 1 - Math.exp(-2 * Math.PI * frequency / rate)

export function rewardSample(context: BaseAudioContext, kind: RewardSample) {
  const rate = context.sampleRate
  const length = lengths[kind]
  const buffer = context.createBuffer(1, Math.ceil(rate * length), rate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(0x52657764 + rewardSamples.indexOf(kind))
  let low = 0, mid = 0, phase = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate
    const noise = random() * 2 - 1
    low += (noise - low) * coefficient(500, rate)
    mid += (noise - mid) * coefficient(2600, rate)
    let signal = 0
    switch (kind) {
      case 'thump': {
        // The sub layer under shots and impacts: a fast pitch-dropping kick with a click.
        phase += 2 * Math.PI * (42 + 90 * Math.exp(-t * 45)) / rate
        signal = Math.sin(phase) * 1.6 * Math.exp(-t * 22) + (mid - low) * 0.8 * Math.exp(-t * 400)
        break
      }
      case 'report': {
        // A distant shot: a dull boom whose echo rolls back off the terrain.
        const boom = low * 2.2 * Math.exp(-t * 7)
        const roll = low * 1.6 * (0.5 + 0.5 * Math.sin(t * 19 + 3 * Math.sin(t * 5))) ** 3 * Math.exp(-t * 3.2)
        signal = boom + (t > 0.12 ? roll : 0)
        break
      }
    }
    const envelope = Math.min(1, t * 1800, (length - t) * 60)
    samples[i] = Math.tanh(signal) * envelope
  }
  return buffer
}
