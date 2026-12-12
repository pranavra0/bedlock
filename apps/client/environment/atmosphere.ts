import { BackSide, Color, Frustum, Matrix4, Mesh, ShaderMaterial, SphereGeometry, type Camera, type Scene } from 'three'
import { makeCloudBanks, type CloudBankRange } from './clouds'
import { atmosphereGLSL, type EnvironmentMaterials } from './materials'
import { palette } from './palette'

const skyColor = /* glsl */ `
  ${atmosphereGLSL}
  varying vec3 vRay;
  uniform vec3 uZenith, uBelow, uCloudLight;

  vec3 skyGradient(vec3 ray) {
    vec3 horizon = horizonColor(ray);
    vec3 hue = mix(horizon, uZenith, smoothstep(-.045, .51, ray.y));
    float solarVeil = smoothstep(.72, .995, dot(ray, uSun));
    // Lifted as it warms, so the glow around the sun stays luminous instead of greying.
    hue = mix(hue, uSkyWarm, .23 * solarVeil) + solarVeil * vec3(.05, .035, 0.0);
    return mix(hue, uBelow, smoothstep(.05, .64, -ray.y));
  }
`

const sunShafts = /* glsl */ `
  float shaft(vec2 fan, float radius, vec2 direction, float width, float reach) {
    vec2 offset = fan - direction;
    float edge = 1.0 - smoothstep(0.0, width * width, dot(offset, offset));
    return edge * (1.0 - smoothstep(reach * .32, reach, radius));
  }

  vec3 scatterSunlight(vec3 sky, vec3 ray) {
    if (dot(ray, uSun) < .80 || ray.y <= 0.0) return sky;

    // Work in the sun's tangent plane so the shafts stay fixed in the world.
    vec3 right = normalize(cross(uSun, vec3(0.0, 1.0, 0.0)));
    vec3 up = cross(right, uSun);
    vec2 offset = vec2(dot(ray, right), dot(ray, up));
    float radius = length(offset);
    vec2 fan = offset / max(radius, .001);

    float beams =
        .21 * shaft(fan, radius, vec2(-.998,  .063), .18, .57)
      + .38 * shaft(fan, radius, vec2(-.940, -.342), .22, .57)
      + .29 * shaft(fan, radius, vec2(-.743, -.669), .15, .48)
      + .16 * shaft(fan, radius, vec2(-.469, -.883), .13, .39)
      + .22 * shaft(fan, radius, vec2( .875, -.485), .18, .53)
      + .18 * shaft(fan, radius, vec2( .993, -.122), .13, .57)
      + .13 * shaft(fan, radius, vec2( .743,  .669), .16, .39)
      + .16 * shaft(fan, radius, vec2(-.643,  .766), .19, .42);
    beams *= smoothstep(.01, .079, radius);

    float glow = .30 * (1.0 - smoothstep(0.0, .24, radius))
      + .45 * (1.0 - smoothstep(0.0, .061, radius));
    float scatter = (glow + beams) * smoothstep(0.0, .13, ray.y);
    vec3 light = mix(uCloudLight, vec3(1.0), .42);
    return mix(sky, light, scatter) + scatter * (1.0 - scatter) * vec3(.10, .075, .015);
  }
`

export function addAtmosphere(scene: Scene, materials: EnvironmentMaterials) {
  const uniforms = {
    ...materials.atmosphere,
    uZenith: { value: new Color(palette.skyZenith) },
    uBelow: { value: new Color(palette.skyBelow) },
    uCloud: { value: new Color(palette.cloud) },
    uCloudLight: { value: new Color(palette.cloudLight) },
  }
  const sky = new Mesh(new SphereGeometry(1, 32, 16), new ShaderMaterial({
    side: BackSide, depthWrite: false, toneMapped: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      void main() {
        vRay = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${skyColor}
      ${sunShafts}
      void main() {
        vec3 ray = normalize(vRay);
        vec3 sky = mix(scatterSunlight(skyGradient(ray), ray), uFieldFogColor, uFieldFogStrength);
        gl_FragColor = vec4(waterVeil(sky, ray, 180.0), 1.0);
        #include <colorspace_fragment>
      }
    `,
  }))
  // The cloud contours live on a second dome, generated from the same billows and
  // distance fields as their interior shading. Only covered pixels run this shader.
  const ranges: CloudBankRange[] = []
  const cloudGeometry = makeCloudBanks(ranges)
  const clouds = new Mesh(cloudGeometry, new ShaderMaterial({
    depthWrite: false, transparent: true, toneMapped: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      varying vec4 vBrush, vPigment;
      attribute vec4 pigment;
      attribute vec4 brush;
      uniform float uTime;
      void main() {
        float drift = .013 * sin(uTime * .022);
        vRay = vec3(position.x + position.z * drift, position.y, position.z - position.x * drift);
        vPigment = pigment;
        vBrush = brush;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(vRay, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${skyColor}
      uniform vec3 uCloud;
      varying vec4 vBrush, vPigment;
      void main() {
        vec3 ray = normalize(vRay);
        float aa = clamp(fwidth(vBrush.x) * .69, .0025, .032);
        float cover = smoothstep(-aa, aa, vBrush.x) * smoothstep(.01, .105, ray.y);
        cover *= mix(smoothstep(-.014, .095, vBrush.x) * .82, 1.0, vPigment.w);
        if (cover < .006) discard;
        float rimWidth = mix(-.023, .008, smoothstep(.23, .65, vPigment.z));
        float silver = (1.0 - smoothstep(rimWidth - aa, rimWidth + aa, vBrush.y))
          * smoothstep(.19, .44, vPigment.z) * smoothstep(-.28, -.03, vBrush.z);
        float fold = vBrush.w;
        float face = smoothstep(.065, .105, vBrush.z) * (1.0 - smoothstep(-.016, .018, fold));
        vec3 cloudShadow = uCloud * vec3(.71, .79, 1.06);
        vec3 cloudFace = mix(uCloud, uCloudLight, .17);
        vec3 pigment = mix(cloudShadow, cloudFace, face);
        float crest = (1.0 - smoothstep(.006, .031, abs(fold))) * smoothstep(.015, .14, vBrush.z)
          * smoothstep(.042, .13, vBrush.x) * smoothstep(.38, .62, vPigment.z);
        pigment = mix(pigment, uCloudLight, max(silver * .94, crest * .76) * vPigment.y);
        pigment = mix(mix(uCloud, uCloudLight, .64), pigment, vPigment.w);
        float baseHaze = (1.0 - smoothstep(-.48, -.10, vBrush.z)) * .26 * vPigment.w;
        pigment = mix(pigment, skyGradient(ray), mix(vPigment.x, 1.0, baseHaze));
        gl_FragColor = vec4(waterVeil(pigment, ray, 180.0), cover * (1.0 - uFieldFogStrength));
        #include <colorspace_fragment>
      }
    `,
  }))
  sky.scale.setScalar(150)
  sky.renderOrder = 100
  sky.frustumCulled = false
  clouds.renderOrder = -100
  clouds.frustumCulled = false
  sky.add(clouds)
  scene.add(sky)
  const tintKeys = ['uZenith', 'uBelow', 'uCloud', 'uCloudLight', 'uSkyHorizon', 'uSkyWarm'] as const
  const normalColors = tintKeys.map(key => uniforms[key].value.clone())
  const meteorColors = [0x260504, 0x46100b, 0x42100c, 0xbc5140, 0x8c2717, 0xff7946].map(value => new Color(value))
  const viewClip = new Matrix4()
  const frustum = new Frustum()
  return {
    meteorTint(amount: number) {
      tintKeys.forEach((key, index) => uniforms[key].value.copy(normalColors[index]).lerp(meteorColors[index], amount))
    },
    update(camera: Camera) {
      sky.position.copy(camera.position)
      camera.updateWorldMatrix(true, false)
      sky.updateWorldMatrix(true, false)
      viewClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(sky.matrixWorld)
      frustum.setFromProjectionMatrix(viewClip)
      // The shader pins the banks to the far plane. Use the screen planes
      // and submit one contiguous span in the original blending order.
      let first: number | undefined
      let end = 0
      for (const { start, count, bounds } of ranges) {
        if (frustum.planes[0].distanceToPoint(bounds.center) < -bounds.radius
          || frustum.planes[1].distanceToPoint(bounds.center) < -bounds.radius
          || frustum.planes[2].distanceToPoint(bounds.center) < -bounds.radius
          || frustum.planes[3].distanceToPoint(bounds.center) < -bounds.radius) continue
        first ??= start
        end = start + count
      }
      clouds.visible = first !== undefined
      if (first !== undefined) cloudGeometry.setDrawRange(first, end - first)
    },
  }
}
