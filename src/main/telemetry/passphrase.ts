import * as fs from 'node:fs'
import * as path from 'node:path'

// The game's telemetry passphrase (Star Citizen SDK, docs/telemetry-service.md § Passphrase): every call to the
// telemetry service sends `authorization: Bearer <passphrase>`. The game makes one when Game Telemetry is turned on and
// saves it in the player's profile, where BCA reads it; the owner can also paste one in Settings › FLIGHT.

/** The longest passphrase the game accepts, in bytes. */
export const PASSPHRASE_MAX = 128
/** The profile attribute that holds the passphrase. */
export const PASSPHRASE_ATTRIBUTE = 'GameTelemetryPassphrase'

/**
 * Why a pasted passphrase cannot be one (never includes it), or null. The text is trimmed first; an empty one is
 * refused here, since clearing is its own request.
 */
export function passphraseProblem(text: unknown): string | null {
  if (typeof text !== 'string') return 'the passphrase must be text'
  const trimmed = text.trim()
  if (trimmed === '') return 'the passphrase is empty'
  if (!/^[\x20-\x7e]+$/.test(trimmed)) return 'the passphrase may hold only printable ASCII characters'
  if (trimmed.length > PASSPHRASE_MAX) return `the passphrase is longer than ${PASSPHRASE_MAX} characters`
  return null
}

/** The `authorization` metadata value for a passphrase. */
export const bearer = (passphrase: string): string => `Bearer ${passphrase}`

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeXml(value: string): string | null {
  let bad = false
  const out = value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, ref: string) => {
    if (ref.startsWith('#x')) return String.fromCodePoint(parseInt(ref.slice(2), 16))
    if (ref.startsWith('#')) return String.fromCodePoint(parseInt(ref.slice(1), 10))
    const named = ENTITIES[ref]
    if (named === undefined) bad = true
    return named ?? whole
  })
  return bad ? null : out
}

export type ProfileLookup = { found: string } | { miss: 'missing' | 'invalid' }

/** What a profile's attributes.xml says about the passphrase: `<Attr name="GameTelemetryPassphrase" value="…"/>`. */
export function passphraseInProfile(xml: string): ProfileLookup {
  for (const tag of xml.matchAll(/<Attr\b([^>]*)>/g)) {
    const attrs = new Map<string, string>()
    for (const a of tag[1]!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs.set(a[1]!, a[2] ?? a[3] ?? '')
    if (attrs.get('name') !== PASSPHRASE_ATTRIBUTE) continue
    const raw = attrs.get('value')
    if (raw === undefined) return { miss: 'missing' }
    const value = decodeXml(raw)
    if (value === null) return { miss: 'invalid' }
    if (value.trim() === '') return { miss: 'missing' }
    return passphraseProblem(value) === null ? { found: value.trim() } : { miss: 'invalid' }
  }
  return { miss: 'missing' }
}

/** The entry of `dir` named `name`, any case, or null. */
function child(dir: string, name: string): string | null {
  try {
    const hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === name.toLowerCase())
    return hit === undefined ? null : path.join(dir, hit)
  } catch {
    return null
  }
}

/** Every client's default profile under a channel folder (`…\StarCitizen\LIVE`), newest modified first. */
export function profileFiles(channelRoot: string): string[] {
  const clients = child(channelRoot, 'USER')
  const client = clients === null ? null : child(clients, 'Client')
  if (client === null) return []
  let entries: string[]
  try {
    entries = fs.readdirSync(client)
  } catch {
    return []
  }
  const files: { file: string; mtime: number }[] = []
  for (const entry of entries) {
    const profiles = child(path.join(client, entry), 'Profiles')
    const def = profiles === null ? null : child(profiles, 'default')
    const file = def === null ? null : child(def, 'attributes.xml')
    if (file === null) continue
    try {
      const st = fs.statSync(file)
      if (st.isFile()) files.push({ file, mtime: st.mtimeMs })
    } catch {
      // gone meanwhile
    }
  }
  return files.sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file)).map((f) => f.file)
}

export type ProfilePassphrase = { passphrase: string; file: string } | { miss: 'no-profile' | 'missing' | 'invalid' }

/** The passphrase the game saved under a channel folder: the newest profile that has a valid one. */
export function readProfilePassphrase(channelRoot: string | null): ProfilePassphrase {
  if (channelRoot === null) return { miss: 'no-profile' }
  const files = profileFiles(channelRoot)
  if (files.length === 0) return { miss: 'no-profile' }
  let invalid = false
  for (const file of files) {
    let xml: string
    try {
      xml = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const lookup = passphraseInProfile(xml)
    if ('found' in lookup) return { passphrase: lookup.found, file }
    if (lookup.miss === 'invalid') invalid = true
  }
  return { miss: invalid ? 'invalid' : 'missing' }
}

/** The channel folder that holds a Game.log (`…\LIVE\Game.log` → `…\LIVE`), or null without a log. */
export const channelRootOf = (logPath: string | null): string | null => (logPath === null ? null : path.dirname(logPath))

export type PassphraseSource = 'manual' | 'profile' | 'none'

export interface PassphraseSourceView {
  source: PassphraseSource
  /** why the profile gave none; null when one was found or a manual one is set */
  profileMiss: 'no-profile' | 'missing' | 'invalid' | null
}

/**
 * The passphrase to send: the one the owner pasted wins over the profile's. `current()` reads the profile again on each
 * call (once per connection attempt), so a Regenerate in the game is picked up on the next attempt; `view()` too (on
 * each flight broadcast, never per frame).
 */
export function createPassphraseSource(deps: { manual(): string | null; channelRoot(): string | null; read?: typeof readProfilePassphrase }): {
  current(): string | null
  view(): PassphraseSourceView
} {
  const read = deps.read ?? readProfilePassphrase
  let last: PassphraseSourceView = { source: 'none', profileMiss: 'no-profile' }
  const current = (): string | null => {
    const manual = deps.manual()
    if (manual !== null) {
      last = { source: 'manual', profileMiss: null }
      return manual
    }
    const profile = read(deps.channelRoot())
    if ('passphrase' in profile) {
      last = { source: 'profile', profileMiss: null }
      return profile.passphrase
    }
    last = { source: 'none', profileMiss: profile.miss }
    return null
  }
  return {
    current,
    /** looks again, so Settings › FLIGHT is right even while telemetry is off */
    view() {
      current()
      return last
    }
  }
}
