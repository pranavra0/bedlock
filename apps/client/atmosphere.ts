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
