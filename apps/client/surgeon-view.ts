import * as THREE from 'three'
import { defaultAppearance } from '../../packages/content/cosmetics/appearance'
import type { ArenaMap } from '../../packages/content/maps'
import { pilotPatches } from '../../packages/content/patches/pilot'
import type { Vec3 } from '../../packages/shared/movement/math'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import type { RagdollWorld } from './character/ragdoll-world'
import { marker } from './map-marker'
import { Runner } from './rendering'

export function makeSurgeon(scene: THREE.Scene, physics: RagdollWorld) {
  return new Runner(scene, physics, false, false, {
    ...defaultAppearance, body: 'b', hair: 'swept', hairColor: 4, hairTip: 3, eyeColor: 2,
    items: {
      faceAccessory: { id: 'mask', tints: [24, 0] },
      headwear: { id: 'beanie', tints: [24, 17] },
      outerwear: { id: 'longcoat', tints: [0, 24] },
      top: { id: 'tee', tints: [24, 17] },
      bottoms: { id: 'joggers', tints: [24, 31] },
      shoes: { id: 'sneakers', tints: [0, 24] },
    },
  })
}

export function surgeonView(scene: THREE.Scene, physics: RagdollWorld, clinic: NonNullable<ArenaMap['clinic']>) {
  const { position, radius, patch, amount } = clinic
  const pin = marker('clinic')
  const pose = { grounded: true, height: pilotMovement.standingHeight, velocity: new THREE.Vector3(),
    boost: new THREE.Vector3(), plunging: false }
  const facing = new THREE.Vector3()
  let doctor: Runner | undefined
  let yaw = Math.PI / 2
  let visited = false
  return (camera: THREE.Camera, pilot: Vec3, active: boolean, treated: boolean, engaged: boolean, elapsed: number) => {
    const distance = Math.hypot(pilot.x - position.x, pilot.y - position.y, pilot.z - position.z)
    const near = distance <= radius
    const prompt = treated ? 'Already treated' : 'Y · ' + amount + ' ' + pilotPatches[patch].name
    pin(camera, active && engaged && (!treated || near) ? position : undefined,
      near ? prompt : distance < 45 ? 'Surgeon' : '', 2.5)
    if (!active || camera.position.distanceTo(position) > 100) {
      doctor?.visible(false)
      visited = treated
      return
    }
    doctor ??= makeSurgeon(scene, physics)
    if (treated && !visited) doctor.express('happy', 1.5)
    visited = treated
    if (distance < 9 && distance > .2) {
      const turn = Math.atan2(position.x - pilot.x, position.z - pilot.z) - yaw
      yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-elapsed * 6))
    }
    facing.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    doctor.visible(true)
    doctor.update(position, pose, yaw, facing, elapsed, true, undefined, undefined, position)
    doctor.hideEquipment()
  }
}
