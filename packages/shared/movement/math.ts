export interface Vec3 {
  x: number
  y: number
  z: number
}

export const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z })
export const plus = (a: Vec3, b: Vec3) => vec(a.x + b.x, a.y + b.y, a.z + b.z)
export const minus = (a: Vec3, b: Vec3) => vec(a.x - b.x, a.y - b.y, a.z - b.z)
export const scale = (v: Vec3, amount: number) => vec(v.x * amount, v.y * amount, v.z * amount)
export const flat = (v: Vec3) => vec(v.x, 0, v.z)
export const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
export const length = (v: Vec3) => Math.hypot(v.x, v.y, v.z)
export const unit = (v: Vec3) => {
  const size = length(v)
  return size > 1e-6 ? scale(v, 1 / size) : vec()
}
export const reject = (v: Vec3, normal: Vec3) => minus(v, scale(normal, dot(v, normal)))
export const cross = (a: Vec3, b: Vec3) => vec(
  a.y * b.z - a.z * b.y,
  a.z * b.x - a.x * b.z,
  a.x * b.y - a.y * b.x,
)
