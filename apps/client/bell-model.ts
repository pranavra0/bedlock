import * as THREE from 'three'

/** Floating bell with a rolled lip, swinging cherry clapper and little feather wings. */
export function heavensBellModel() {
  const frame = new THREE.Group()
  const body = new THREE.Group()
  frame.add(body)
  const paint = (color: number) => new THREE.MeshBasicMaterial({ color })
  const dark = paint(0x321b40), cream = paint(0xfff9d6), cherry = paint(0xff4258)
  const ink = new THREE.MeshBasicMaterial({ color: 0x321b40, side: THREE.BackSide })
  const gold = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 n;
      void main() {
        n = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 n;
      void main() {
        float light = dot(normalize(n), normalize(vec3(-.55,.7,.45)));
        vec3 c = light < -.18 ? vec3(.75,.09,.025) :
                 light < .25 ? vec3(1.,.32,.02) :
                 light < .89 ? vec3(1.,.68,.055) : vec3(1.,.94,.48);
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
  })
  function outlined(geometry: THREE.BufferGeometry, material: THREE.Material, width: number) {
    const mesh = new THREE.Mesh(geometry, material)
    const border = new THREE.Mesh(geometry, ink)
    border.scale.setScalar(1 + width)
    mesh.add(border)
    body.add(mesh)
    return mesh
  }
  const profile = [[0,-2.1],[3.4,-2.1],[3.72,-2],[3.85,-1.8],[3.82,-1.5],[3.63,-1.3],
    [3.28,-1.12],[3,-.7],[2.78,.1],[2.7,1.06],[2.56,1.68],[2.28,2.21],[1.86,2.65],
    [1.24,2.98],[.62,3.14],[0,3.18]]
  outlined(new THREE.LatheGeometry(profile.map(([r,y]) => new THREE.Vector2(r,y)), 64), gold, .045)
  outlined(new THREE.TorusGeometry(.72, .29, 12, 36), gold, .12).position.y = 3.48
  const stripe = new THREE.Mesh(new THREE.TorusGeometry(3.02, .135, 12, 64), cherry)
  stripe.rotation.x = Math.PI / 2
  stripe.position.y = -.68
  body.add(stripe)
  const ball = new THREE.SphereGeometry(1, 24, 16)
  const clapper = outlined(ball, cherry, .12)
  clapper.scale.setScalar(.98)
  clapper.position.y = -2.3
  const shine = new THREE.Mesh(ball, cream)
  shine.scale.set(.24,.14,.1)
  shine.position.set(-.33,-.24,.88)
  clapper.add(shine)
  const wings = [-1, 1].map(side => {
    const eye = new THREE.Mesh(ball, dark)
    eye.scale.set(.23,.52,.19)
    eye.position.set(side * .68,.63,2.62)
    body.add(eye)
    const glint = new THREE.Mesh(ball, cream)
    glint.position.set(-.16,.48,.9)
    glint.scale.set(.32,.14,.22)
    eye.add(glint)
    const wing = new THREE.Group()
    wing.position.set(side * 2.5, .4, 0)
    wing.scale.x = side
    body.add(wing)
    for (let i = 0; i < 3; i++) {
      const feather = outlined(ball, cream, .1)
      feather.scale.set(1.62 - i * .24,.5,.43)
      feather.rotation.z = .68 - i * .34
      feather.position.set(1.12 - .1 * i, 1 - .64 * i, 0)
      wing.add(feather)
    }
    return wing
  })
  return { frame, animate(time: number, strike: number) {
    body.position.y = .28 * Math.sin(time * 2)
    body.rotation.z = .09 * Math.sin(time * 2.5) + strike * Math.sin(time * 18) * .62
    clapper.position.x = body.rotation.z * -2
    wings.forEach(wing => { wing.rotation.z = wing.scale.x * .26 * Math.sin(time * 5) })
  } }
}
