export const illustratedKind = {
  concrete: 11,
  enamel: 17,
  glass: 18,
  metal: 19,
  stone: 20,
  porcelain: 21,
  sandstone: 22,
} as const

const { concrete, enamel, glass, porcelain, stone, sandstone } = illustratedKind

export const illustratedMaterialsGLSL = /* glsl */ `
  vec3 illustratedSolid(int kind, vec3 paint, vec3 world, vec3 normal, vec3 eye, float height, float rimScale, float distanceToEye) {
    float incidence = dot(normal, uSun);
    float sun = kind == ${sandstone} ? smoothstep(.20, .78, incidence) : surfaceDaylight(world, normal, incidence);
    float upright = 1.0 - smoothstep(.35, .85, abs(normal.y));
    float underside = smoothstep(.05, .85, -normal.y);
    float focus = 1.0 - smoothstep(35.0, 105.0, distanceToEye);
    // The paint wash follows the part, with a small pocket of cooler color at the foot and below overhangs.
    if (kind == ${concrete} || kind == ${stone} || kind == ${sandstone}) {
      float foot = upright * (1.0 - smoothstep(.02, .17, height));
      float wash = upright * (smoothstep(.12, .91, height) - .5);
      float cool = .62 * foot + .38 * underside;
      vec3 base = paint * (1.0 + .34 * wash);
      base = mix(base, base * vec3(.60, .76, 1.04), cool * (1.0 + .65 * (1.0 - sun)));
      if (kind == ${concrete}) return celWithDaylight(base, normal, eye, rimScale, incidence, sun);

      // Stone catches light as broad facets. Upturned shelves pick up a little warm bounce from their own color.
      float shelf = smoothstep(.16, .78, normal.y) * sun;
      base *= mix(vec3(.90, .98, 1.06), vec3(1.10, 1.04, .92), shelf);
      return kind == ${sandstone} ? celGround(base, world, normal)
        : celWithDaylight(base, normal, eye, 0.0, incidence, sun);
    }

    vec3 reflection = reflect(-eye, normal);
    float facing = clamp(abs(dot(normal, eye)), 0.0, 1.0);
    float glancing = (1.0 - facing) * (1.0 - facing);
    vec3 sky = mix(uSkyHorizon, uRimTint, .37);
    vec3 base = celWithDaylight(paint, normal, eye, rimScale * .45, incidence, sun);
    if (kind == ${enamel}) {
      float roll = smoothstep(-.35, .72, reflection.y);
      float sheen = smoothstep(.82, .97, dot(reflection, uSun)) * sun * focus;
      base *= mix(vec3(.88, .83, .92), vec3(1.09, 1.05, 1.02), roll);
      float flash = smoothstep(.954, .966, dot(reflection, uSun)) * sun;
      return mix(base, uSunTint, .04 * roll + .15 * sheen + .43 * flash);
    }

    if (kind == ${porcelain}) {
      vec3 shade = mix(vec3(.68,.72,1.12), vec3(1.0), sun);
      return base * shade * mix(.84, 1.0, smoothstep(.0, .45, height));
    }

    if (kind == ${glass}) {
      // Sample a distant painted sky by direction, so adjacent floors share
      // the same cloud silhouettes and the reflection tracks the chase camera.
      float elevation = smoothstep(-.38, .52, reflection.y);
      float dusk = smoothstep(.0, .055, paint.r - paint.g);
      vec3 zenith = mix(vec3(.07,.40,.88), vec3(.94,.24,.46), dusk);
      vec3 pane = mix(paint * vec3(.32,.46,.72), zenith, elevation);
      pane = mix(pane, sky, .24 * glancing + .16 * (1.0 - abs(reflection.y)));
      vec2 q = reflection.xz * 4.5 / (1.25 + reflection.y)
        + vec2(uTime * .028, uTime * .011);
      float cover = cloudNoise(q) * .65 + cloudNoise(q * 2.3 + 4.1) * .35;
      float edge = max(.012, fwidth(cover));
      float cloud = smoothstep(.58 - edge, .58 + edge, cover) * smoothstep(-.08, .24, reflection.y);
      pane = mix(pane, mix(sky, vec3(1.), smoothstep(.58,.67,cover)), cloud * .68);

      // A broad diagonal catchlight with a fine trailing edge.
      float sweep = dot(reflection.xz, vec2(normal.z, -normal.x)) - .55 * reflection.y;
      float aa = max(.003, fwidth(sweep));
      float stripe = 1.0 - smoothstep(.042, .042 + aa, abs(sweep - .32));
      float line = 1.0 - smoothstep(.006, .006 + aa, abs(sweep - .40));
      float flash = smoothstep(.988,.998,dot(reflection, uSun)) * sun;
      return mix(pane * mix(.69, 1., sun), vec3(1.), .30 * stripe + .22 * line * focus + .46 * flash);
    }

    // Metal has a sharper cool strip and a warm sliver on the opposite shoulder.
    float strip = smoothstep(.02, .18, reflection.y) * (1.0 - smoothstep(.47, .72, reflection.y));
    float glint = smoothstep(.935, .988, dot(reflection, uSun)) * sun * focus;
    base *= mix(vec3(.70, .81, .98), vec3(.98, 1.04, 1.09), smoothstep(-.48, .20, reflection.y));
    base = mix(base, mix(paint, sky, .65), (.06 + .26 * strip + .08 * glancing) * (.65 + .35 * sun));
    return mix(base, uSunTint, .24 * glint);
  }
`
