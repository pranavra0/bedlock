import { TICK } from './tuning'

export class FixedClock {
  private lag = 0

  advance(elapsed: number, step: () => void, speed = 1) {
    // Bound catch-up work when a slow frame runs at an accelerated playtest speed.
    this.lag += Math.min(Math.min(elapsed, 0.15) * speed, 1.5)
    while (this.lag + 1e-9 >= TICK) {
      step()
      this.lag = Math.max(0, this.lag - TICK)
    }
    return this.lag / TICK
  }

  reset() {
    this.lag = 0
  }
}
