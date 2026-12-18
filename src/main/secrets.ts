import type { KeyProvider, KeySource } from '../shared/protocol'
import { isObject, quarantine, readIfExists, writeFileAtomic } from './persistence'
import { passphraseProblem } from './telemetry/passphrase'

/** The part of Electron's safeStorage the store needs; tests inject a fake. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

/** What the store keeps: the AI readers' API keys and the game's telemetry passphrase (Settings › FLIGHT). */
export type SecretName = KeyProvider | 'telemetry'

export interface SecretStore {
  /** Encrypts and saves the key; throws (without the key in the message) when it cannot. */
  set(provider: SecretName, key: string): Promise<void>
  clear(provider: SecretName): Promise<void>
  /** the key, or null when none is stored or it cannot be decrypted on this PC */
  get(provider: SecretName): string | null
  /** a stored key that can be decrypted here */
  has(provider: SecretName): boolean
  /** a blob is stored but cannot be decrypted here (another profile, encryption unavailable) */
  unreadable(provider: SecretName): boolean
  /** set when secrets.json was corrupt and moved aside or could not be read; null otherwise */
  readonly warning: string | null
}

export const MAX_KEY_LENGTH = 500
export const ENCRYPTION_UNAVAILABLE = 'KEY NOT SAVED: this PC cannot encrypt secrets (OS encryption is unavailable)'
const PROVIDERS: SecretName[] = ['claude', 'openai', 'telemetry']

/** An explanation when `key` cannot be a key (never includes the key), else null. */
export function validateKey(key: unknown): string | null {
  if (typeof key !== 'string' || key === '') return 'key must be a non-empty string'
  if (key.length > MAX_KEY_LENGTH) return `key must be at most ${MAX_KEY_LENGTH} characters`
  if (/\s/.test(key)) return 'key must not contain whitespace'
  return null
}

type Blobs = Partial<Record<SecretName, string>>

/**
 * Keys live in `file` as base64 of the safeStorage-encrypted bytes, never in plain text. A blob that
 * cannot be decrypted (another user profile, a reinstalled OS) is reported as unreadable, not as a key.
 * Writes are serialized and built from the state at write time, so concurrent changes never lose each other.
 */
export function createSecretStore(file: string, safeStorage: SafeStorageLike): SecretStore {
  let blobs: Blobs = {}
  const plain = new Map<SecretName, string>() // keys that decrypted at load or were just encrypted
  let warning: string | null = null

  const tryDecrypt = (blob: string): string | null => {
    try {
      return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(blob, 'base64')) : null
    } catch {
      return null
    }
  }

  try {
    const text = readIfExists(file)
    if (text !== null) {
      let raw: unknown
      try {
        raw = JSON.parse(text)
      } catch {
        raw = undefined
      }
      if (isObject(raw)) {
        for (const p of PROVIDERS) if (typeof raw[p] === 'string' && raw[p] !== '') blobs[p] = raw[p]
      } else {
        warning = quarantine(file)
          ? 'SECRETS FILE WAS CORRUPT: saved API keys were moved aside, set them again'
          : 'SECRETS FILE IS CORRUPT AND COULD NOT BE MOVED ASIDE: saved API keys are unavailable'
      }
    }
  } catch (e) {
    warning = `SECRETS FILE NOT READABLE: ${e instanceof Error ? e.message : String(e)}`
  }
  for (const p of PROVIDERS) {
    const blob = blobs[p]
    const key = blob ? tryDecrypt(blob) : null
    if (key !== null) plain.set(p, key)
  }

  let chain: Promise<unknown> = Promise.resolve()
  /** Runs `change` after earlier changes; it returns the new blobs (or null for no change), which are written and then adopted. */
  const serialized = (change: () => Blobs | null, after: () => void): Promise<void> => {
    const run = chain.then(async () => {
      const next = change()
      if (next === null) return
      await writeFileAtomic(file, JSON.stringify(next))
      blobs = next
      after()
    })
    chain = run.catch(() => {})
    return run
  }

  return {
    set(provider, key) {
      // the passphrase is stored trimmed; it may hold spaces inside, which an API key may not
      if (provider === 'telemetry' && typeof key === 'string') key = key.trim()
      const problem = provider === 'telemetry' ? passphraseProblem(key) : validateKey(key)
      if (problem) return Promise.reject(new Error(problem))
      return serialized(
        () => {
          if (!safeStorage.isEncryptionAvailable()) throw new Error(ENCRYPTION_UNAVAILABLE)
          let blob: string
          try {
            blob = safeStorage.encryptString(key).toString('base64')
          } catch {
            throw new Error('KEY NOT SAVED: encryption failed')
          }
          if (tryDecrypt(blob) !== key) throw new Error('KEY NOT SAVED: the encrypted key could not be read back')
          return { ...blobs, [provider]: blob }
        },
        () => plain.set(provider, key)
      )
    },
    clear(provider) {
      return serialized(
        () => {
          if (!(provider in blobs)) return null
          const { [provider]: _removed, ...rest } = blobs
          return rest
        },
        () => plain.delete(provider)
      )
    },
    get: (provider) => plain.get(provider) ?? null,
    has: (provider) => plain.has(provider),
    unreadable: (provider) => provider in blobs && !plain.has(provider),
    get warning() {
      return warning
    }
  }
}

const ENV_VARS: Record<KeyProvider, string> = { claude: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY' }

/**
 * The key source that would be used for each provider: a readable key typed in the app wins over the
 * environment; an unreadable stored key is skipped (see keysUnreadable). Claude may still authenticate
 * through an `ant` CLI profile that the SDK finds on its own; that is not detectable here and reports 'none'.
 */
export function keyStatus(store: SecretStore, env: NodeJS.ProcessEnv = process.env): Record<KeyProvider, KeySource> {
  const source = (p: KeyProvider): KeySource => (store.has(p) ? 'app' : (env[ENV_VARS[p]] ?? '') !== '' ? 'env' : 'none')
  return { claude: source('claude'), openai: source('openai') }
}

/** Providers with a stored key that cannot be read on this PC (the user has to set it again). */
export function keysUnreadable(store: SecretStore): Record<KeyProvider, boolean> {
  return { claude: store.unreadable('claude'), openai: store.unreadable('openai') }
}
