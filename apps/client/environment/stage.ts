import {
  AmbientLight, DepthTexture, DirectionalLight, FogExp2, Matrix4, MeshDepthMaterial, OrthographicCamera,
  Scene, UnsignedIntType, Vector3, WebGLRenderer, WebGLRenderTarget, type Camera,
} from 'three'
import { addAtmosphere } from './atmosphere'
import { EnvironmentKit } from './kit'
import { EnvironmentMaterials, staticShadowLayer } from './materials'
import { palette, quality, readQuality, style } from './palette'
import { makePost } from './post'

function bakeSun(renderer: WebGLRenderer, scene: Scene, materials: EnvironmentMaterials, center: Vector3) {
  const { span, resolution } = style.shadow
  const camera = new OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 1, 175)
  camera.position.copy(center).addScaledVector(materials.atmosphere.uSun.value, 88)
  camera.lookAt(center)
  camera.updateMatrixWorld()
  camera.layers.set(staticShadowLayer)
  const depth = new DepthTexture(resolution, resolution, UnsignedIntType)
  const target = new WebGLRenderTarget(resolution, resolution, { depthTexture: depth })
  const override = new MeshDepthMaterial()
  scene.overrideMaterial = override
  renderer.setRenderTarget(target)
  renderer.render(scene, camera)
  renderer.setRenderTarget(null)
  scene.overrideMaterial = null
  override.dispose()
  materials.setSunDepth(depth, new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
}

export function makeStage(canvas: HTMLCanvasElement, build: (kit: EnvironmentKit) => void,
  shadowCenter: readonly [number, number, number], tier = readQuality(window.location.search)) {
  const renderer = new WebGLRenderer({ canvas, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality[tier].pixelRatio))
  renderer.info.autoReset = false

  const scene = new Scene()
  scene.fog = new FogExp2(palette.skyHorizon, style.fog.actorDensity)
  const materials = new EnvironmentMaterials()
  // Legacy actor materials take the same sun direction and a cool ambient fill.
  scene.add(new AmbientLight(palette.rim, 1.62))
  const sun = new DirectionalLight(palette.sun, 2.3)
  sun.position.copy(materials.atmosphere.uSun.value)
  scene.add(sun)

  const kit = new EnvironmentKit(scene, materials)
  build(kit)
  kit.build()
  bakeSun(renderer, scene, materials, new Vector3(...shadowCenter))
  const atmosphere = addAtmosphere(scene, materials)
  const post = makePost(renderer, materials, tier)

  return {
    scene,
    renderer,
    resize: post.resize,
    render(camera: Camera, now: number) {
      atmosphere.update(camera, now)
      post.render(scene, camera, now)
    },
  }
}
