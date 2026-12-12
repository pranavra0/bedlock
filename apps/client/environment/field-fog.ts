import { Color } from 'three'

export const fieldFogUniforms = {
  uFieldFogColor: { value: new Color(0xbacbd1) },
  uFieldFogStrength: { value: 0 },
  uFieldFogDensity: { value: 0 },
}

export const fieldFogGLSL = /* glsl */ `
  uniform vec3 uFieldFogColor;
  uniform float uFieldFogStrength, uFieldFogDensity;

  float fieldFogOpacity(float distanceToEye) {
    float depth = distanceToEye * uFieldFogDensity;
    return uFieldFogStrength * (1.0 - exp(-depth * depth));
  }

  vec3 throughFieldFog(vec3 color, float distanceToEye) {
    return mix(color, uFieldFogColor, fieldFogOpacity(distanceToEye));
  }
`
