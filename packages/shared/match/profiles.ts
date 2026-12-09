import { validateAppearance, type Appearance } from '../../content/cosmetics/appearance'

/**
 * How each connected pilot looks, keyed by operator ID. Profiles are
 * presentation only: they travel beside the match, never inside its
 * snapshots, so they cannot affect simulation or parity.
 */
export class ProfileTable {
  private readonly profiles = new Map<string, Appearance>()

  /** Records a joining pilot's appearance, accepting anything and validating it. */
  join(id: string, appearance: unknown) {
    this.profiles.set(id, validateAppearance(appearance))
  }

  leave(id: string) { return this.profiles.delete(id) }

  /** Outfit changes are allowed between rounds only, so nobody changes clothes mid-fight. */
  change(id: string, appearance: unknown, status: string) {
    if (!this.profiles.has(id) || (status !== 'lobby' && status !== 'finished')) return false
    this.profiles.set(id, validateAppearance(appearance))
    return true
  }

  get(id: string) { return this.profiles.get(id) }

  table(): Record<string, Appearance> { return Object.fromEntries(this.profiles) }
}

/** Reads a `profiles` message from the server, dropping anything malformed. */
export function readProfiles(value: unknown) {
  const profiles = new Map<string, Appearance>()
  if (typeof value !== 'object' || value === null) return profiles
  for (const [id, appearance] of Object.entries(value)) {
    if (id.length <= 64) profiles.set(id, validateAppearance(appearance))
  }
  return profiles
}
