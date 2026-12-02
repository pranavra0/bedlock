import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { WebGLRenderer, type Camera, type Scene } from 'three'
import { quality, readQuality } from './environment/palette'
import { resizeActorOutlines } from './character/lighting'

export function makeGameRenderer(canvas: HTMLCanvasElement, tier = readQuality(location.search)) {
  const smaa = import.meta.env.DEV && new URLSearchParams(location.search).get('aa') === 'smaa'
  const renderer = new WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: tier === 'high' && !smaa })
  renderer.setPixelRatio(Math.min(devicePixelRatio, quality[tier].pixelRatio))
  renderer.info.autoReset = false
  const composer = smaa ? new EffectComposer(renderer) : undefined
  let scenePass: RenderPass | undefined
  return {
    renderer,
    resize(width: number, height: number) {
      renderer.setSize(width, height, false)
      composer?.setSize(width, height)
      resizeActorOutlines(width, height)
    },
    render(scene: Scene, camera: Camera) {
      renderer.info.reset()
      if (!composer) {
        renderer.render(scene, camera)
        return
      }
      if (!scenePass) {
        scenePass = new RenderPass(scene, camera)
        composer.addPass(scenePass)
        composer.addPass(new SMAAPass())
        composer.addPass(new OutputPass())
      }
      scenePass.camera = camera
      composer.render()
    },
  }
}
