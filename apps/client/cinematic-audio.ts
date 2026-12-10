import { seededRandom } from '../../packages/shared/match/random'

/**
 * The barrage's trailer sounds, built once per audio context around the recorded explosion: a sub drop and the
 * reversed blast into the first impact, and the blast itself with a baked hall.
 */
export interface CinematicSounds {
  /** The first beam: a sub drop as the world goes dark under the reversed blast, a silent beat into `dropImpact`. */
  drop: AudioBuffer
  /** Every blast: the recorded explosion with a dark hall carrying its tail. */
  blast: AudioBuffer
}

/** Seconds into `drop` where the blast lands. */
export const dropImpact = 0.9

/** `recorded` is the decoded `orbital-blast` sample. */
export async function renderCinematic(rate: number, recorded: AudioBuffer): Promise<CinematicSounds> {
  const play: Build = (context, out) => {
    const source = context.createBufferSource()
    source.buffer = recorded
    source.connect(out)
    source.start(0)
  }
  const [drop, suck, blast] = await Promise.all([
    render(rate, 4.6, 0.55, (context, out) => subDrop(context, out, 0)),
    render(rate, 2.4, 0.9, play),
    // Mostly dry so the hit stays in your chest; the hall only carries the tail.
    render(rate, 8, 0.3, play),
  ])
  // The reversed blast swells up to the impact, then a dead-silent beat before the blast.
  const gap = Math.floor(rate * 0.06)
  const end = Math.floor(rate * dropImpact) - gap
  for (let channel = 0; channel < 2; channel++) {
    const target = drop.getChannelData(channel)
    const source = suck.getChannelData(channel)
    const span = Math.min(end, source.length)
    for (let i = 0; i < span; i++) target[end - 1 - i] += source[i] * 0.9 * Math.min(1, i / (rate * 0.01))
    // Everything but the sub's tail ducks out for the silent beat.
    for (let i = end; i < end + gap; i++) target[i] *= 0.15
  }
  normalize(drop, 0.92)
  return { drop, blast }
}

type Build = (context: OfflineAudioContext, out: AudioNode) => void

async function render(rate: number, seconds: number, hallLevel: number, build: Build) {
  const context = new OfflineAudioContext(2, Math.ceil(rate * seconds), rate)
  const out = context.createGain()
  const dry = context.createGain()
  const wet = context.createGain()
  const hall = context.createConvolver()
  hall.normalize = true
  hall.buffer = cathedral(context)
  dry.gain.value = 0.75
  wet.gain.value = hallLevel
  out.connect(dry).connect(context.destination)
  out.connect(hall).connect(wet).connect(context.destination)
  build(context, out)
  const buffer = await context.startRendering()
  normalize(buffer, 0.92)
  return buffer
}

function normalize(buffer: AudioBuffer, peak: number) {
  let max = 0
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    for (const sample of buffer.getChannelData(channel)) max = Math.max(max, Math.abs(sample))
  }
  if (max < 1e-6) return
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel)
    for (let i = 0; i < samples.length; i++) samples[i] *= peak / max
  }
}

/** A dark stone hall: six seconds, losing its highs as it dies, decorrelated left and right. */
function cathedral(context: BaseAudioContext) {
  const rate = context.sampleRate
  const buffer = context.createBuffer(2, Math.ceil(rate * 6), rate)
  for (let channel = 0; channel < 2; channel++) {
    const samples = buffer.getChannelData(channel)
    const random = seededRandom(0x4361746 + channel * 977)
    const predelay = Math.floor(rate * 0.045)
    let low = 0
    for (let i = predelay; i < samples.length; i++) {
      const t = (i - predelay) / rate
      const cutoff = 5200 * Math.exp(-t * 1.1) + 220
      low += (random() * 2 - 1 - low) * (1 - Math.exp(-2 * Math.PI * cutoff / rate))
      samples[i] = low * Math.exp(-t * 0.95) * Math.min(1, t * 5 + 0.1)
    }
  }
  return buffer
}

function saturator(context: BaseAudioContext, amount: number) {
  const shaper = context.createWaveShaper()
  const curve = new Float32Array(2048)
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / 1023.5 - 1) * amount) / Math.tanh(amount)
  shaper.curve = curve
  shaper.oversample = '4x'
  return shaper
}

function noise(context: BaseAudioContext, seconds: number, seed: number) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(seed)
  for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1
  return buffer
}

/** The drop: a sine diving into the floor, driven hard so it growls on any speaker, with a thump on its front. */
function subDrop(context: OfflineAudioContext, out: AudioNode, at: number, level = 1) {
  const drive = saturator(context, 3.2)
  const body = context.createGain()
  body.gain.setValueAtTime(0.0001, at)
  body.gain.exponentialRampToValueAtTime(level, at + 0.008)
  body.gain.setTargetAtTime(level * 0.55, at + 0.25, 0.6)
  body.gain.setTargetAtTime(0.0001, at + 2.6, 0.5)
  const shelf = context.createBiquadFilter()
  shelf.type = 'lowpass'
  shelf.frequency.value = 900
  body.connect(drive).connect(shelf).connect(out)
  for (const [ratio, gain] of [[1, 0.85], [2, 0.3], [3, 0.12]] as const) {
    const oscillator = context.createOscillator()
    oscillator.frequency.setValueAtTime(96 * ratio, at)
    oscillator.frequency.exponentialRampToValueAtTime(24 * ratio, at + 3.4)
    const voice = context.createGain()
    voice.gain.value = gain
    oscillator.connect(voice).connect(body)
    oscillator.start(at)
    oscillator.stop(at + 4)
  }
  const thump = context.createBufferSource()
  thump.buffer = noise(context, 0.3, 0x44726f70)
  const thumpFilter = context.createBiquadFilter()
  thumpFilter.type = 'lowpass'
  thumpFilter.frequency.setValueAtTime(900, at)
  thumpFilter.frequency.exponentialRampToValueAtTime(90, at + 0.2)
  const thumpGain = context.createGain()
  thumpGain.gain.setValueAtTime(level * 1.4, at)
  thumpGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.28)
  thump.connect(thumpFilter).connect(thumpGain).connect(out)
  thump.start(at)
}
