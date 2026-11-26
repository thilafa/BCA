import type { KeyProvider, KeySource } from '../shared/protocol'
import { isObject, readIfExists, writeFileAtomic } from './persistence'

/** The part of Electron's safeStorage the store needs; tests inject a fake. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

export interface SecretStore {
  /** Encrypts and saves the key; throws (without the key in the message) when it cannot. */
  set(provider: KeyProvider, key: string): Promise<void>
  clear(provider: KeyProvider): Promise<void>
  get(provider: KeyProvider): string | null
  has(provider: KeyProvider): boolean
}

export const MAX_KEY_LENGTH = 500
export const ENCRYPTION_UNAVAILABLE = 'KEY NOT SAVED: this PC cannot encrypt secrets (OS encryption is unavailable)'
const PROVIDERS: KeyProvider[] = ['claude', 'openai']

/** An explanation when `key` cannot be a key (never includes the key), else null. */
export function validateKey(key: unknown): string | null {
  if (typeof key !== 'string' || key === '') return 'key must be a non-empty string'
  if (key.length > MAX_KEY_LENGTH) return `key must be at most ${MAX_KEY_LENGTH} characters`
  if (/\s/.test(key)) return 'key must not contain whitespace'
  return null
}

/**
 * Keys live in `file` as base64 of the safeStorage-encrypted bytes, never in plain text. A blob that
 * cannot be decrypted (another user profile, a reinstalled OS) reads as no key.
 */
export function createSecretStore(file: string, safeStorage: SafeStorageLike): SecretStore {
  const blobs: Partial<Record<KeyProvider, string>> = {}
  try {
    const raw: unknown = JSON.parse(readIfExists(file) ?? 'null')
    if (isObject(raw)) for (const p of PROVIDERS) if (typeof raw[p] === 'string' && raw[p] !== '') blobs[p] = raw[p]
  } catch {
    // unparseable: treated as empty; the next set/clear rewrites it
  }
  const persist = (next: Partial<Record<KeyProvider, string>>): Promise<void> => writeFileAtomic(file, JSON.stringify(next))

  return {
    async set(provider, key) {
      const problem = validateKey(key)
      if (problem) throw new Error(problem)
      if (!safeStorage.isEncryptionAvailable()) throw new Error(ENCRYPTION_UNAVAILABLE)
      let blob: string
      try {
        blob = safeStorage.encryptString(key).toString('base64')
      } catch {
        throw new Error('KEY NOT SAVED: encryption failed')
      }
      await persist({ ...blobs, [provider]: blob })
      blobs[provider] = blob
    },
    async clear(provider) {
      if (!(provider in blobs)) return
      const { [provider]: _removed, ...rest } = blobs
      await persist(rest)
      delete blobs[provider]
    },
    get(provider) {
      const blob = blobs[provider]
      if (!blob || !safeStorage.isEncryptionAvailable()) return null
      try {
        return safeStorage.decryptString(Buffer.from(blob, 'base64'))
      } catch {
        return null
      }
    },
    has: (provider) => provider in blobs
  }
}

const ENV_VARS: Record<KeyProvider, string> = { claude: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY' }

/**
 * Where each provider's key would come from. A key typed in the app wins over the environment.
 * Claude may still authenticate through an `ant` CLI profile that the SDK finds on its own; that is
 * not detectable here and reports as 'none'.
 */
export function keyStatus(store: SecretStore, env: NodeJS.ProcessEnv = process.env): Record<KeyProvider, KeySource> {
  const source = (p: KeyProvider): KeySource => (store.has(p) ? 'app' : (env[ENV_VARS[p]] ?? '') !== '' ? 'env' : 'none')
  return { claude: source('claude'), openai: source('openai') }
}
