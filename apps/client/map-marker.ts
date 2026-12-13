import * as THREE from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'
import { glyphBadgeCanvas } from './patch-badges'

const symbols = {
  flag: { color: 0xff4661, path: 'M58 468V58Q157 9 258 64T459 59L405 177L459 287Q358 348 255 290T130 275V468Z' },
  goal: { color: 0x62ffe1, path: 'M50 460V56H462V460H369V149H143V460ZM213 233H299V460H213Z' },
  crown: { color: 0xffca39, path: 'M88 352L44 112L169 218L256 49L343 218L468 112L424 352ZM95 392H417V462H95Z' },
  bell: { color: 0xffcb39, path: 'M72 372Q52 348 96 306C125 268 80 111 211 89V57Q256 23 301 57V89C432 111 387 268 416 306Q460 348 440 372ZM184 408H328A72 62 0 0 1 184 408Z' },
  siren: { color: 0xff4168, path: 'M45 390H467V455H45ZM99 350L123 207A135 135 0 0 1 389 207L413 350ZM51 143L27 71L91 93ZM461 143L421 93L485 71Z' },
  clinic: { color: 0x4de6c1, path: 'M180 48H332V180H464V332H332V464H180V332H48V180H180Z' },
}

export function marker(icon: keyof typeof symbols) {
  const el = document.createElement('div')
  el.style.cssText = 'position:fixed;transform:translate(-50%,-50%);pointer-events:none;text-align:center;white-space:nowrap;filter:drop-shadow(0 2px 1px #24193388)'
  const { path, color } = symbols[icon]
  const badge = glyphBadgeCanvas(path, color)
  badge.style.cssText = 'width:34px;height:34px'
  const caption = document.createElement('div')
  caption.style.cssText = 'background:#241933ed;color:white;border-radius:12px;padding:3px 9px;font:bold 12px system-ui'
  el.append(badge, caption)
  el.hidden = true
  document.body.append(el)
  const timer = icon === 'bell' ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : undefined
  if (timer) {
    timer.style.cssText = 'position:absolute;left:50%;top:50%;width:46px;height:46px;transform:translate(-50%,-54%) rotate(-90deg)'
    timer.innerHTML = '<circle cx="23" cy="23" r="21" fill="none" stroke="#fff0a7" stroke-width="3" pathLength="1"/>'
    el.append(timer)
  }
  const point = new THREE.Vector3()
  return (camera: THREE.Camera, at?: Vec3, label = '', height = 5, remaining?: number) => {
    el.hidden = !at
    if (!at) return
    if (timer) {
      timer.style.display = remaining === undefined ? 'none' : ''
      timer.style.strokeDasharray = remaining + ' 1'
    }
    point.copy(at)
    point.y += height
    point.applyMatrix4(camera.matrixWorldInverse)
    point.z = Math.min(-0.01, point.z)
    point.applyMatrix4(camera.projectionMatrix)
    const edge = Math.max(1, Math.abs(point.x) / Math.max(.4, 1 - 180 / innerWidth), Math.abs(point.y) / .74)
    el.style.left = (1 + point.x / edge) * 50 + '%'
    el.style.top = (1 - point.y / edge) * 50 + '%'
    caption.hidden = !label
    if (caption.textContent !== label) caption.textContent = label
  }
}
