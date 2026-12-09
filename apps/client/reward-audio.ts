import { seededRandom } from '../../packages/shared/match/random'

/**
 * Physical reward and punch layers, synthesized once per context. Rewards are things landing in the
 * pilot's hands rather than jingles: tonal content stays low (under ~1.2 kHz) and the brightness is noise.
 */
export const rewardSamples = ['chip', 'weapon', 'ability', 'satchel', 'airshot', 'thump', 'report'] as const
export type RewardSample = typeof rewardSamples[number]

const lengths: Record<RewardSample, number> = {
  chip: 0.24, weapon: 0.55, ability: 0.8, satchel: 0.28, airshot: 0.42, thump: 0.18, report: 1.1,
}

const coefficient = (frequency: number, rate: number) => 1 - Math.exp(-2 * Math.PI * frequency / rate)

export function rewardSample(context: BaseAudioContext, kind: RewardSample) {
  const rate = context.sampleRate
  const length = lengths[kind]
  const buffer = context.createBuffer(1, Math.ceil(rate * length), rate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(0x52657764 + rewardSamples.indexOf(kind))
  let low = 0, mid = 0, phase = 0, grain = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate
    const noise = random() * 2 - 1
    low += (noise - low) * coefficient(500, rate)
    mid += (noise - mid) * coefficient(2600, rate)
    let signal = 0
    switch (kind) {
      case 'chip': {
        // A dull glassy clack with a trickle of sand behind it.
        const clack = (mid - low) * 1.6 * Math.exp(-t * 160)
        const body = Math.sin(2 * Math.PI * 540 * t) * 0.42 * Math.exp(-t * 34)
          + Math.sin(2 * Math.PI * 940 * t) * 0.26 * Math.exp(-t * 46)
          + Math.sin(2 * Math.PI * 1180 * t) * 0.14 * Math.exp(-t * 58)
        if (t > 0.02 && random() < 0.004 * Math.exp(-t * 9)) grain = 1
        grain *= 0.996
        const sand = (noise - mid) * grain * 0.35
        signal = clack + body + sand
        break
      }
      case 'weapon': {
        // Two mechanical clacks (rack, then seat) and a heavy low whomp as it settles into the hands.
        const clackA = (mid - low * 0.6) * 2.2 * Math.exp(-t * 220)
        const late = t - 0.11
        const clackB = late > 0 ? (mid - low * 0.4) * 2.6 * Math.exp(-late * 160)
          + Math.sin(2 * Math.PI * 720 * late) * 0.3 * Math.exp(-late * 60) : 0
        if (late > 0) phase += 2 * Math.PI * (46 + 60 * Math.exp(-late * 30)) / rate
        const whomp = late > 0 ? Math.sin(phase) * 1.2 * Math.exp(-late * 9) * Math.min(1, late * 300) : 0
        signal = clackA + clackB + whomp + low * 0.5 * Math.exp(-Math.abs(late) * 25)
        break
      }
      case 'ability': {
        // An inhale: a swelling, opening whoosh over a low fifth that blooms and fades.
        const swell = Math.sin(Math.PI * Math.min(1, t / length)) ** 1.6
        const open = 0.3 + 0.7 * Math.min(1, t / 0.45)
        const whoosh = (low * (1 - open) + mid * open) * 1.4 * swell
        const hum = (Math.sin(2 * Math.PI * 55 * t) * 0.8 + Math.sin(2 * Math.PI * 82.5 * t) * 0.45
          + Math.sin(2 * Math.PI * 110 * t) * 0.18) * swell
        signal = whoosh + hum
        break
      }
      case 'satchel': {
        // A soft leathery thud: something packed and useful.
        phase += 2 * Math.PI * (70 + 80 * Math.exp(-t * 40)) / rate
        signal = Math.sin(phase) * 0.9 * Math.exp(-t * 18) + low * 1.4 * Math.exp(-t * 30)
          + (mid - low) * 0.5 * Math.exp(-t * 120)
        break
      }
      case 'airshot': {
        // A deep thunk under a dry crack, heard as a reward rather than a chime.
        phase += 2 * Math.PI * (55 + 140 * Math.exp(-t * 28)) / rate
        signal = Math.sin(phase) * 1.3 * Math.exp(-t * 9) + noise * 0.9 * Math.exp(-t * 90)
          + Math.sin(2 * Math.PI * 310 * t) * 0.4 * Math.exp(-t * 22)
          + Math.sin(2 * Math.PI * 520 * t) * 0.25 * Math.exp(-t * 30)
        break
      }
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
