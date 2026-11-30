import { TICK } from './tuning'

export class FixedClock {
  private lag = 0

  advance(elapsed: number, step: () => void) {
    this.lag += Math.min(elapsed, 0.15)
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
