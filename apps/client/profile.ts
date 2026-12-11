import { defaultAppearance, validateAppearance, type Appearance } from '../../packages/content/cosmetics/appearance'

/** The local pilot's look and last result, kept in this browser only. There are no accounts. */
const appearanceKey = 'bedlock:pilot'
const lastMatchKey = 'bedlock:last-match'

export function loadAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(appearanceKey)
    return saved ? validateAppearance(JSON.parse(saved)) : structuredClone(defaultAppearance)
  } catch {
    return structuredClone(defaultAppearance)
  }
}

export function saveAppearance(appearance: Appearance) {
  try { localStorage.setItem(appearanceKey, JSON.stringify(appearance)) } catch { /* Keep it for this session. */ }
}

export interface LastMatch { place: number; pilots: number; patches: number; kills: number; deaths: number; at: number }

export function loadLastMatch(): LastMatch | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(lastMatchKey) ?? 'null')
    if (saved && [saved.place, saved.pilots, saved.patches, saved.kills, saved.deaths, saved.at].every(Number.isFinite)) return saved
  } catch { /* No record. */ }
  return undefined
}

export function saveLastMatch(result: LastMatch) {
  try { localStorage.setItem(lastMatchKey, JSON.stringify(result)) } catch { /* Not essential. */ }
}
