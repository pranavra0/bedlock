import { BoxGeometry, CylinderGeometry, Group, Mesh, OctahedronGeometry, TorusGeometry, type BufferGeometry, type Object3D } from 'three'
import { cel } from './character/outfit/paint'

// Build in harness space. Each moving assembly goes through the same merge and ink pass as the GLB rigs.
export function seraphModel() {
  const root = new Group()
  const ivory = cel(0xfff4de)
  const navy = cel(0x271549)
  const gold = cel(0xffb526)
  const scarlet = cel(0xeb2855)
  const plasma = cel(0xfff3ac, 'suit', { emissive: 0xff9222 })
  const plate = new CylinderGeometry(0.66, 1, 2, 6)
  const gem = new OctahedronGeometry()
  const block = new BoxGeometry(2, 2, 2)
  function part(parent: Group, shape: BufferGeometry, paint: typeof gold,
    x: number, y: number, z: number, w: number, h: number, d: number, roll = 0) {
    const mesh = new Mesh(shape, paint)
    mesh.position.set(x, y, z)
    mesh.scale.set(w, h, d)
    mesh.rotation.z = roll
    parent.add(mesh)
    return mesh
  }
  part(root, plate, navy, 0, 0, -0.12, 0.34, 0.3, 0.22)
  part(root, gem, gold, 0, 0, -0.32, 0.28, 0.41, 0.16)
  part(root, gem, scarlet, 0, 0, -0.41, 0.19, 0.3, 0.14)
  part(root, gem, plasma, 0, 0, -0.53, 0.055, 0.19, 0.04)

  const crown = new Group()
  crown.name = 'crown'
  crown.position.set(0, 0.62, -0.37)
  root.add(crown)
  part(crown, new TorusGeometry(0.63, 0.036, 6, 48), gold, 0, 0, 0, 1, 1, 1)
  part(crown, new TorusGeometry(0.55, 0.012, 4, 48), plasma, 0, 0, 0, 1, 1, 1)
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6
    part(crown, gem, i % 3 ? gold : plasma, -0.64 * Math.sin(angle), 0.64 * Math.cos(angle), 0,
      0.058, i % 3 ? 0.11 : 0.29, 0.055, angle)
  }
  for (const s of [-1, 1]) {
    // Floating pauldrons and gauntlets leave the pilot's own weapon hand free.
    const arm = new Group()
    arm.name = 'arm' + s
    arm.position.set(s * 0.67, 0.12, 0)
    root.add(arm)
    part(arm, plate, navy, 0, -0.37, 0, 0.16, 0.4, 0.16, s * 0.18)
    part(arm, plate, gold, 0, 0, 0, 0.39, 0.13, 0.36, s * 0.34)
    part(arm, plate, ivory, 0, 0.09, 0, 0.4, 0.16, 0.38, s * 0.34)
    part(arm, gem, scarlet, s * 0.1, 0.08, -0.32, 0.1, 0.19, 0.06, -s * 0.48)
    part(arm, plate, ivory, s * 0.1, -0.59, 0.09, 0.27, 0.26, 0.26, s * 0.18)
    part(arm, plate, gold, s * 0.15, -0.79, 0.09, 0.28, 0.055, 0.27)
    part(arm, block, navy, s * 0.15, -0.96, 0.15, 0.18, 0.14, 0.17)
    for (let i = -1; i <= 1; i++) part(arm, block, gold, s * 0.15 + i * 0.12, -1.02, 0.26, 0.052, 0.1, 0.1)
    for (let i = 0; i < 3; i++) {
      const wing = new Group()
      wing.name = 'wing' + s + '/' + i
      wing.position.set(s * 0.26, 0.04, -0.27 - i * 0.09)
      root.add(wing)
      const size = 1 - i * 0.13
      wing.scale.setScalar(size)
      part(wing, gem, navy, 0, 1, 0, 0.24, 1.14, 0.13)
      part(wing, gem, ivory, s * 0.05, 1.35, 0, 0.21, 1.19, 0.16)
      part(wing, gem, gold, -s * 0.11, 1.37, 0, 0.086, 1.02, 0.115)
      part(wing, gem, scarlet, s * 0.21, 0.93, 0, 0.12, 0.81, 0.09, -s * 0.14)
      part(wing, gem, plasma, 0, 1.05, -0.135, 0.06, 0.66, 0.05)
    }
  }
  return root
}

export function animateSeraph(nodes: Map<string, Object3D>, time: number, sinceDash: number, boosting: boolean) {
  const flare = Math.exp(-sinceDash * 6)
  const crown = nodes.get('crown')!
  crown.rotation.z = time * 0.42 - flare * 1.6
  crown.scale.setScalar(1 + flare * 0.42)
  for (const s of [-1, 1]) {
    const arm = nodes.get('arm' + s)!
    arm.rotation.x = -0.2 - flare * 1.2
    arm.rotation.z = s * (0.11 + Math.sin(time * 2) * 0.06 + flare * 0.35)
    for (let i = 0; i < 3; i++) {
      const wing = nodes.get('wing' + s + '/' + i)!
      wing.rotation.z = -s * (0.67 + i * 0.62 + Math.sin(time * 2.5 + i) * 0.07 + (i - 1) * flare * 0.28)
      wing.rotation.y = s * ((boosting ? 0.78 : 0.22) - flare * 0.46)
    }
  }
}
