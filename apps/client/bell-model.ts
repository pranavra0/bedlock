import * as THREE from 'three'

/** Stepped enamel, hammered gold and a sun seal on both faces of the bell. */
export function celestialGong() {
  const frame = new THREE.Group()
  const disc = new THREE.Group()
  frame.add(disc)
  const ink = new THREE.MeshBasicMaterial({ color: 0x251738 })
  const red = new THREE.MeshLambertMaterial({ color: 0xff4226, emissive: 0x71091c, flatShading: true })
  const gold = new THREE.MeshLambertMaterial({ color: 0xffbc26, emissive: 0xab4d0b, flatShading: true })
  const silk = new THREE.MeshBasicMaterial({ color: 0xfff4b4 })
  const box = new THREE.BoxGeometry()
  function beam(x: number, y: number, w: number, h: number, d: number, material: THREE.Material, angle = 0) {
    const mesh = new THREE.Mesh(box, material)
    mesh.position.set(x, y, 0)
    mesh.scale.set(w, h, d)
    mesh.rotation.z = angle
    frame.add(mesh)
  }
  // Upturned lintel, braided hangers and twin vermilion streamers.
  beam(0, 4.95, 9.6, 0.52, 0.65, red)
  beam(0, 5.32, 9.6, 0.34, 0.87, ink)
  beam(0, 4.63, 9.6, 0.13, 0.76, gold)
  const tails: THREE.Group[] = []
  for (const side of [-1, 1]) {
    beam(side * 5.46, 5.53, 1.55, 0.36, 0.87, ink, side * 0.3)
    beam(side * 5.44, 5.24, 1.52, 0.21, 0.74, gold, side * 0.3)
    beam(side * 2.22, 3.93, 0.19, 1.75, 0.2, silk, -side * 0.36)
    beam(side * 4.8, 4.37, 0.4, 1.6, 0.46, gold)
    const tail = new THREE.Group()
    tail.position.set(side * 4.8, 3.7, 0)
    frame.add(tail)
    tails.push(tail)
    const knot = new THREE.Mesh(new THREE.OctahedronGeometry(0.48), gold)
    knot.scale.y = 1.6
    tail.add(knot)
    for (let i = -1; i <= 1; i++) {
      const ribbon = new THREE.Mesh(box, i ? red : silk)
      ribbon.scale.set(i ? 0.22 : 0.11, i ? 3.5 : 2.8, 0.12)
      ribbon.position.set(i * 0.21, -0.48 - ribbon.scale.y / 2, 0)
      ribbon.rotation.z = i * 0.05
      tail.add(ribbon)
    }
  }
  const profile = [[0, 1], [0.5, 0.95], [0.95, 0.72], [1.12, 0.38], [1.3, 0.25],
    [2.88, 0.19], [3.18, 0.32], [3.42, 0.55], [3.85, 0.55], [4, 0.39], [4, 0]]
  const section = [...profile, ...profile.slice(0, -1).reverse().map(([r, z]) => [r, -z])]
  const face = new THREE.Mesh(new THREE.LatheGeometry(section.map(([r, z]) => new THREE.Vector2(r, z)), 96),
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { strike: { value: 0 } },
      vertexShader: `
        varying vec3 p, n, eye;
        void main() {
          p = position;
          n = normalMatrix * normal;
          vec4 v = modelViewMatrix * vec4(position, 1.);
          eye = -v.xyz;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `
        varying vec3 p, n, eye;
        uniform float strike;
        void main() {
          float r = length(p.xz);
          float a = atan(p.z, p.x);
          vec3 dark = vec3(.018,.009,.046), cream = vec3(1.,.96,.59);
          vec3 N = normalize(n) * (gl_FrontFacing ? 1. : -1.);
          float shine = sin(a*3. + r*.54) * .45 + dot(N,normalize(vec3(-.4,.8,.6)));
          vec3 brass = mix(vec3(.77,.16,.022), vec3(1.,.61,.055), step(.05,shine));
          brass = mix(brass, cream, step(.68,shine));
          vec3 c = brass;
          if (r > 1.06 && r < 3.43) {
            c = dark;
            if (r > 1.27 && r < 3.12) {
              c = mix(vec3(.018,.066,.12), vec3(.027,.24,.29), step(.24,shine));
              float petal = abs(fract(a*1.90986+.5)-.5);
              float diamond = abs(r-2.14) + petal*2.15;
              if (diamond < .79) c = brass;
              if (diamond < .54) c = vec3(.88,.065,.035);
              if (diamond < .26) c = cream;
            }
            if (abs(r-3.2)<.05 || abs(r-1.21)<.048) c = cream;
          }
          if (r > 3.91 || abs(dot(N,normalize(eye))) < .18) c = dark;
          if (r < .72) c = mix(vec3(1.,.29,.035), cream, step(.27,shine));
          gl_FragColor = vec4(mix(c,cream,strike),1.);
          #include <colorspace_fragment>
        }`,
    }))
  face.rotation.x = Math.PI / 2
  disc.add(face)
  return { frame, animate(t: number, pulse: number) {
    frame.position.y = 0.35 + Math.sin(t * 1.8) * 0.22
    disc.rotation.x = Math.sin(t * 43) * pulse * 0.48
    face.material.uniforms.strike.value = pulse
    tails.forEach((tail, i) => {
      tail.rotation.z = Math.sin(t * 2.8 + i) * 0.14 + (i ? 1 : -1) * (0.12 + pulse * 1.2)
    })
  } }
}
