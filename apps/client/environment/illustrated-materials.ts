export const illustratedKind = {
  concrete: 11,
  enamel: 17,
  glass: 18,
  metal: 19,
  stone: 20,
  water: 21,
  sandstone: 22,
  lake: 23,
} as const

const { concrete, enamel, glass, metal, stone, water, sandstone } = illustratedKind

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
      float cool = .13 * foot + .13 * underside;
      vec3 base = paint * (1.0 + .13 * wash);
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
      return mix(base, mix(paint, uSunTint, .52), .12 * roll + .21 * sheen);
    }

    if (kind == ${glass}) {
      // A blue sky wash, with one soft diagonal reflection band on the pane.
      vec2 across = vec2(normal.z, -normal.x);
      float diagonal = height + dot(world.xz, across) * .079;
      float ribbon = 1.0 - smoothstep(.055, .13, abs(fract(diagonal + .5) - .5));
      float reflectedSky = smoothstep(-.25, .72, reflection.y);
      base *= vec3(.68, .89, 1.10);
      float reflectionAmount = .13 + .17 * reflectedSky + .12 * glancing + .14 * ribbon * focus;
      return mix(base, sky, reflectionAmount * (1.0 - .28 * underside));
    }

    // Metal has a sharper cool strip and a warm sliver on the opposite shoulder.
    float strip = smoothstep(.02, .18, reflection.y) * (1.0 - smoothstep(.47, .72, reflection.y));
    float glint = smoothstep(.935, .988, dot(reflection, uSun)) * sun * focus;
    base *= mix(vec3(.70, .81, .98), vec3(.98, 1.04, 1.09), smoothstep(-.48, .20, reflection.y));
    base = mix(base, mix(paint, sky, .65), (.06 + .26 * strip + .08 * glancing) * (.65 + .35 * sun));
    return mix(base, uSunTint, .24 * glint);
  }

  vec3 illustratedWater(vec3 paint, vec3 world, vec3 normal, vec3 eye, float distanceToEye, float shore) {
    vec2 p = world.xz;
    float skyAngle = 1.0 - clamp(abs(dot(normal, eye)), 0.0, 1.0);
    float mirror = .16 + .48 * skyAngle * skyAngle;
    float sun = castLight(world, normal, max(.1, dot(normal, uSun))) * cloudLight(world);
    float t = uTime * .65;
    float flow = sin(p.y * 1.55 - t + 1.65 * sin(p.x * .25 + p.y * .18));
    float breaks = sin(p.x * 1.04 - p.y * .31) + .57 * sin(p.x * 2.29 + p.y * .41 - t * .42);
    float wake = smoothstep(.86, .99 + fwidth(flow), flow) * smoothstep(.15, .94, breaks);
    float detail = 1.0 - smoothstep(26.0, 95.0, distanceToEye);
    vec3 depth = mix(paint * vec3(.43, .75, .91), paint * vec3(.78, .94, 1.02), sun);
    depth = mix(depth, mix(paint * vec3(.70, .96, .91), paint * vec3(1.45, 1.34, 1.04), sun), shore);
    vec3 sky = mix(uSkyHorizon, horizonColor(-eye), .30);
    vec3 body = mix(depth, sky, mirror * (.62 + .38 * sun));
    return mix(body, mix(sky, uRimTint, .22), wake * detail * (.14 + .20 * sun));
  }
`
