import { Color, Vector4 } from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'

const maxLights = 3
export const explosionLightUniforms = {
  uExplosionCount: { value: 0 },
  uExplosionPosition: { value: Array.from({ length: maxLights }, () => new Vector4()) },
  uExplosionEnergy: { value: Array.from({ length: maxLights }, () => new Vector4()) },
}

export function setExplosionLight(index: number, point: Vec3, radius: number, energy: number, heat: number, color?: Color) {
  explosionLightUniforms.uExplosionPosition.value[index].set(point.x, point.y, point.z, radius)
  explosionLightUniforms.uExplosionEnergy.value[index].set(energy,
    color?.r ?? 1, color?.g ?? 0.16 + 0.45 * heat, color?.b ?? 0.027 + 0.213 * heat)
}

export const explosionLightingGLSL = /* glsl */ `
  uniform int uExplosionCount;
  uniform vec4 uExplosionPosition[${maxLights}], uExplosionEnergy[${maxLights}];

  vec3 explosionLight(vec3 world, vec3 normal, vec3 paint) {
    vec3 added = vec3(0.);
    for (int i = 0; i < ${maxLights}; i++) {
      if (i >= uExplosionCount) break;
      vec4 lamp = uExplosionPosition[i];
      vec3 ray = lamp.xyz - world;
      float distanceSquared = dot(ray, ray);
      if (distanceSquared >= lamp.w * lamp.w) continue;
      float distanceToLight = sqrt(distanceSquared);
      vec4 energy = uExplosionEnergy[i];
      float facing = dot(normal, ray / max(distanceToLight, .001));
      float band = .16 + smoothstep(.08, .24, facing) * .41 + smoothstep(.58, .74, facing) * .43;
      float falloff = 1. - distanceToLight / lamp.w;
      added += energy.yzw * (.22 + paint * .78) * band * falloff * falloff * energy.x;
    }
    return min(added, vec3(.70));
  }
`
