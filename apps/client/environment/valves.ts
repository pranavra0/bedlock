import { Color, DoubleSide, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial, type Object3D } from 'three'
import { atmosphereGLSL, type EnvironmentMaterials } from './materials'

// A single draw for the pressure wheels. Blade motion and status markers use the shared stage clock.
export function addPressureWheels(root: Object3D, materials: EnvironmentMaterials) {
  const geometry = new PlaneGeometry(2, 2)
  const vents = [
    { x: -76, y: 34, z: -131.83, size: 4.75, phase: 0 },
    { x: -31, y: 34, z: -131.83, size: 4.75, phase: 1.8 },
    { x: 67.3, y: 15.9, z: -88.75, size: 2.7, phase: 3.2 },
  ]
  geometry.setAttribute('wheelPhase', new InstancedBufferAttribute(new Float32Array(vents.map(vent => vent.phase)), 1))
  const wheels = new InstancedMesh(geometry, new ShaderMaterial({
    side: DoubleSide,
    toneMapped: false,
    uniforms: {
      ...materials.atmosphere,
      uIron: { value: new Color(0x5b6974) },
      uOxide: { value: new Color(0xbc8e69) },
      uSignal: { value: new Color(0xffd39e) },
    },
    vertexShader: /* glsl */ `
      attribute float wheelPhase;
      varying vec2 vDisc;
      varying vec3 vWorld;
      varying float vPhase;
      void main() {
        vDisc = position.xy;
        vPhase = wheelPhase;
        vec4 placed = modelMatrix * instanceMatrix * vec4(position, 1.);
        vWorld = placed.xyz;
        gl_Position = projectionMatrix * viewMatrix * placed;
      }
    `,
    fragmentShader: /* glsl */ `
      ${atmosphereGLSL}
      uniform vec3 uIron, uOxide, uSignal;
      varying vec2 vDisc;
      varying vec3 vWorld;
      varying float vPhase;
      void main() {
        float r = length(vDisc);
        if (r > 1.) discard;
        float angle = atan(vDisc.y, vDisc.x);
        float tick = uTime * (0.27 + vPhase * .065) + vPhase;
        float spoke = sin((angle + tick + r * .7) * 7.);
        float edge = max(.03, fwidth(spoke));
        float blade = smoothstep(.08 - edge, .08 + edge, spoke);
        float ring = smoothstep(.84, .87, r);
        float hub = 1. - smoothstep(.24, .27, r);
        float band = smoothstep(.65, .71, r);
        vec3 paint = mix(uIron * .26, uIron * (0.56 + band * .29), max(blade, hub));
        float bolts = smoothstep(.89, .92, sin(angle * 16.)) * smoothstep(.905, .921, r) * (1. - smoothstep(.949, .971, r));
        paint = mix(paint, uOxide * (.6 + bolts * .4), ring);
        float glow = (1. - smoothstep(.13, .22, r)) * (.52 + .22 * sin(2.35 * tick));
        paint = mix(paint, uSignal, glow);
        vec3 ray = vWorld - cameraPosition;
        float distanceToEye = length(ray);
        float haze = veil(cameraPosition, vWorld, distanceToEye);
        gl_FragColor = vec4(mix(paint, horizonColor(ray / max(distanceToEye, .001)), haze * .94), 1.);
        #include <colorspace_fragment>
      }
    `,
  }), vents.length)
  const pose = new Matrix4()
  for (const [i, vent] of vents.entries()) {
    wheels.setMatrixAt(i, pose.makeScale(vent.size, vent.size, 1).setPosition(vent.x, vent.y, vent.z))
  }
  wheels.instanceMatrix.needsUpdate = true
  wheels.name = 'Sluice pressure wheel batch'
  root.add(wheels)
}
