import {
  Color, CylinderGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry,
  ShaderMaterial, Vector3, type Scene,
} from 'three'
import { salvageDeck, salvageRail } from '../../../packages/content/maps/salvage'
import type { SalvagePose } from '../../../packages/shared/combat/salvage'
import { addStageSolid } from './architecture'
import { fieldFogGLSL, fieldFogUniforms } from './field-fog'
import { EnvironmentKit } from './kit'
import type { EnvironmentMaterials } from './materials'

const up = new Vector3(0, 1, 0)
const { x: width, y: thickness, z: depth } = salvageDeck.size

export class SalvageView {
  private readonly deck = new Group()
  private readonly trolley = new Group()
  private readonly cables: InstancedMesh
  private readonly coupler: Mesh<PlaneGeometry, ShaderMaterial>
  private readonly transform = new Object3D()
  private readonly hook = new Vector3()
  private readonly anchor = new Vector3()
  private readonly cable = new Vector3()

  constructor(scene: Scene, private readonly materials: EnvironmentMaterials, graybox: boolean) {
    const deckKit = new EnvironmentKit(this.deck, materials)
    addStageSolid(deckKit, salvageDeck, graybox ? 'graybox' : 'standard')
    const deckTrim = deckKit.frame(0, 0, 0)
    if (!graybox) {
      for (const side of [-1, 1]) {
        deckTrim.part('hazard', [0, 0.19, side * depth / 2], [width, 0.27, 0.08])
        deckTrim.part('steel', [0, 0.41, side * (depth / 2 - 0.32)], [width - 0.2, 0.06, 0.3])
        for (const x of [-5.5, -3.7, 3.7, 5.5]) {
          deckTrim.part('recess', [x, -0.29, side * depth / 2], [0.9, 0.19, 0.15])
        }
      }
    }
    deckKit.build({ bakeShadow: false, drawInk: false })

    const trolleyKit = new EnvironmentKit(this.trolley, materials)
    const frame = trolleyKit.frame(0, 0, 0)
    frame.part('steel', [0, -0.7, 0], [4.2, 1.6, 4.2])
    if (!graybox) {
      frame.part('hazard', [0, -1.2, 2.11], [4.15, 0.41, 0.3])
      for (const x of [-1.25, 1.25]) frame.part('recess', [x, -0.75, 2.18], [0.6, 0.42, 0.16])
    }
    trolleyKit.build({ bakeShadow: false, drawInk: false })
    this.trolley.position.copy(salvageRail.center)
    this.cables = new InstancedMesh(new CylinderGeometry(0.037, 0.047, 1, 5), new MeshBasicMaterial({ color: 0x663f3e }), 4)
    this.cables.frustumCulled = false

    this.coupler = new Mesh(new PlaneGeometry(3.55, 0.28), new ShaderMaterial({
      toneMapped: false,
      uniforms: {
        ...fieldFogUniforms,
        uSignal: { value: new Color(0xffae59) }, uHot: { value: new Color(0xffe7ae) },
        time: { value: 0 }, loadSignal: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vDistance;
        void main() {
          vUv = uv;
          vec4 view = modelViewMatrix * vec4(position, 1.);
          vDistance = length(view.xyz);
          gl_Position = projectionMatrix * view;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSignal, uHot;
        uniform float time, loadSignal;
        varying vec2 vUv;
        varying float vDistance;
        ${fieldFogGLSL}
        void main() {
          float stripes = smoothstep(.30, .68, sin((vUv.x * 5. + vUv.y * .42 - time * .78) * 6.283));
          vec3 signal = mix(uSignal * (.23 + loadSignal * .18), uHot, stripes * loadSignal);
          gl_FragColor = vec4(throughFieldFog(signal, vDistance), 1.);
          #include <colorspace_fragment>
        }
      `,
    }))
    this.coupler.position.set(0, -1.13, 2.31)
    if (!graybox) this.trolley.add(this.coupler)
    scene.add(this.deck, this.trolley, this.cables)
  }

  update(pose: SalvagePose | undefined, time: number) {
    this.materials.setSalvageShadow(pose)
    this.deck.visible = Boolean(pose)
    this.cables.visible = pose?.phase === 'lifting'
    this.coupler.material.uniforms.time.value = time
    this.coupler.material.uniforms.loadSignal.value = Number(this.cables.visible)
    this.trolley.position.x = pose?.position.x ?? 0
    if (!pose) return
    this.deck.position.copy(pose.position)
    this.deck.rotation.y = pose.yaw
    if (!this.cables.visible) return
    this.deck.updateMatrixWorld()
    let index = 0
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      this.hook.set(x * 5.8, thickness / 2, z * 2.15)
      this.deck.localToWorld(this.hook)
      this.anchor.copy(this.trolley.position).add(this.cable.set(x * 1.25, -1.1, z * 1.05))
      this.cable.subVectors(this.anchor, this.hook)
      const length = this.cable.length()
      this.transform.position.copy(this.anchor).lerp(this.hook, 0.5)
      this.transform.quaternion.setFromUnitVectors(up, this.cable.multiplyScalar(1 / length))
      this.transform.scale.set(1, length, 1)
      this.transform.updateMatrix()
      this.cables.setMatrixAt(index++, this.transform.matrix)
    }
    this.cables.instanceMatrix.needsUpdate = true
  }
}
