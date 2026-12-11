/**
 * Anime speed lines: thin white wedges reaching in from the screen's edge, redrawn in a new pattern a few times a
 * second so they flicker. Strength follows how fast the pilot is going, so a capped Thrust build looks fast.
 */
export class SpeedLines {
  private readonly canvas = document.createElement('canvas')
  private readonly g = this.canvas.getContext('2d')!
  private shown = 0
  private redraw = 0

  /** Sits just above `view`, under the HUD. */
  constructor(view: HTMLElement) {
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' })
    this.canvas.setAttribute('aria-hidden', 'true')
    view.after(this.canvas)
  }

  /** `strength` runs 0–1. */
  update(strength: number, elapsed: number) {
    this.shown += (strength - this.shown) * (1 - Math.exp(-elapsed * 8))
    this.redraw -= elapsed
    if (this.redraw > 0) return
    this.redraw = 1 / 24
    const { canvas, g } = this
    const width = canvas.clientWidth, height = canvas.clientHeight
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
    g.clearRect(0, 0, width, height)
    if (this.shown < 0.03) return
    const cx = width / 2, cy = height / 2
    const outer = Math.hypot(cx, cy) * 1.05
    const count = Math.round(18 + 40 * this.shown)
    g.fillStyle = '#ffffff'
    for (let index = 0; index < count; index++) {
      const angle = Math.random() * Math.PI * 2
      // Faster: the lines reach farther in toward the crosshair.
      const inner = outer * (0.78 - 0.3 * this.shown * Math.random())
      const spread = (0.004 + Math.random() * 0.01) * (0.6 + this.shown)
      g.globalAlpha = (0.12 + Math.random() * 0.3) * this.shown
      g.beginPath()
      g.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner)
      g.lineTo(cx + Math.cos(angle - spread) * outer, cy + Math.sin(angle - spread) * outer)
      g.lineTo(cx + Math.cos(angle + spread) * outer, cy + Math.sin(angle + spread) * outer)
      g.closePath()
      g.fill()
    }
    g.globalAlpha = 1
  }
}
