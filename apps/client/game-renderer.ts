import { WebGLRenderer, type Camera, type Scene } from 'three'
import { quality, readQuality } from './environment/palette'
import { resizeActorOutlines } from './character/lighting'

export function makeGameRenderer(canvas: HTMLCanvasElement, tier = readQuality(location.search)) {
  const renderer = new WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: tier === 'high' })
  renderer.setPixelRatio(Math.min(devicePixelRatio, quality[tier].pixelRatio))
  renderer.info.autoReset = false
  return {
    renderer,
    resize(width: number, height: number) {
      renderer.setSize(width, height, false)
      resizeActorOutlines(width, height)
    },
    render(scene: Scene, camera: Camera) {
      renderer.info.reset()
      renderer.render(scene, camera)
    },
  }
}
