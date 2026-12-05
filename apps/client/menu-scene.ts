import { PerspectiveCamera } from 'three'

export function createMenuCamera() {
  const camera = new PerspectiveCamera(52, 1, 0.1, 400)
  camera.position.set(35, 26, 57)
  camera.lookAt(7, 12.5, -23)
  return camera
}
