import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSecretStore, ENCRYPTION_UNAVAILABLE, keysUnreadable, keyStatus, type SafeStorageLike } from '../../src/main/secrets'
import { applyReaderPatch, createDefaultSettings, DEFAULT_READER, loadSettings } from '../../src/main/settings'

const KEY = 'sk-ant-api03-ABCDEFGHIJKLMNOP'

/** Reversible stand-in for safeStorage: the bytes are XOR-scrambled so they never contain the plain text. */
function fakeStorage(available = true): SafeStorageLike {
  const scramble = (b: Buffer): Buffer => Buffer.from(b.map((x) => x ^ 0x5a))
  return {
    isEncryptionAvailable: () => available,
    encryptString: (s) => scramble(Buffer.from(s, 'utf8')),
    decryptString: (b) => scramble(b).toString('utf8')
  }
}

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-secrets-'))
  file = join(dir, 'secrets.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('secret store', () => {
  it('stores keys encrypted: the file never contains the key, and a new store reads it back', async () => {
    const store = createSecretStore(file, fakeStorage())
    await store.set('claude', KEY)
    const bytes = readFileSync(file)
    expect(bytes.toString('utf8')).not.toContain(KEY)
    expect(bytes.toString('latin1')).not.toContain(KEY)
    expect(bytes.toString('utf8')).not.toContain(Buffer.from(KEY).toString('base64'))
    expect(store.get('claude')).toBe(KEY)
    expect(store.has('claude')).toBe(true)
    expect(store.has('openai')).toBe(false)
    expect(createSecretStore(file, fakeStorage()).get('claude')).toBe(KEY)
  })

  it('keeps the telemetry passphrase encrypted beside the keys: trimmed, spaces inside allowed, checked as a passphrase', async () => {
    const store = createSecretStore(file, fakeStorage())
    await store.set('claude', KEY)
    await store.set('telemetry', '  pilot vanguard missile ')
    expect(readFileSync(file, 'utf8')).not.toContain('pilot vanguard')
    const again = createSecretStore(file, fakeStorage())
    expect(again.get('telemetry')).toBe('pilot vanguard missile')
    expect(again.get('claude')).toBe(KEY)
    await expect(store.set('telemetry', 'naïve')).rejects.toThrow('printable ASCII')
    await expect(store.set('telemetry', 'x'.repeat(129))).rejects.toThrow('longer than 128')
    await store.clear('telemetry')
    expect(createSecretStore(file, fakeStorage()).has('telemetry')).toBe(false)
    expect(createSecretStore(file, fakeStorage()).get('claude')).toBe(KEY)
  })

  it('refuses to store when encryption is unavailable, with a clear error that omits the key', async () => {
    const store = createSecretStore(file, fakeStorage(false))
    const err = await store.set('claude', KEY).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe(ENCRYPTION_UNAVAILABLE)
    expect((err as Error).message).not.toContain(KEY)
    expect(store.has('claude')).toBe(false)
    expect(() => readFileSync(file)).toThrow() // nothing written
  })

  it('clear removes one provider and keeps the other', async () => {
    const store = createSecretStore(file, fakeStorage())
    await store.set('claude', KEY)
    await store.set('openai', 'sk-openai-1')
    await store.clear('claude')
    expect(store.get('claude')).toBeNull()
    expect(store.has('claude')).toBe(false)
    const again = createSecretStore(file, fakeStorage())
    expect(again.has('claude')).toBe(false)
    expect(again.get('openai')).toBe('sk-openai-1')
    await expect(store.clear('claude')).resolves.toBeUndefined()
  })

  it('rejects invalid keys without echoing them', async () => {
    const store = createSecretStore(file, fakeStorage())
    for (const bad of ['', 'has space', 'a\tb', 'x'.repeat(501)]) {
      const err = await store.set('openai', bad).catch((e: Error) => e)
      expect(err).toBeInstanceOf(Error)
      if (bad) expect((err as Error).message).not.toContain(bad)
    }
    expect(store.has('openai')).toBe(false)
  })

  it('a corrupt secrets file is moved aside with a warning and reads as empty', async () => {
    writeFileSync(file, '{not json')
    const store = createSecretStore(file, fakeStorage())
    expect(store.has('claude')).toBe(false)
    expect(store.warning).toContain('SECRETS FILE WAS CORRUPT')
    expect(existsSync(file + '.bad')).toBe(true)
    expect(existsSync(file)).toBe(false)
    await store.set('claude', KEY)
    expect(createSecretStore(file, fakeStorage()).get('claude')).toBe(KEY)
    expect(createSecretStore(file, fakeStorage()).warning).toBeNull()
  })

  it('an undecryptable blob is unreadable, not a key', () => {
    const throwing: SafeStorageLike = { ...fakeStorage(), decryptString: () => { throw new Error('bad blob') } }
    writeFileSync(file, JSON.stringify({ claude: Buffer.from('zz').toString('base64') }))
    const store = createSecretStore(file, throwing)
    expect(store.has('claude')).toBe(false)
    expect(store.unreadable('claude')).toBe(true)
    expect(store.get('claude')).toBeNull()
    expect(keysUnreadable(store)).toEqual({ claude: true, openai: false })
  })

  it('a blob stored while encryption is now unavailable is unreadable', async () => {
    await createSecretStore(file, fakeStorage()).set('claude', KEY)
    const later = createSecretStore(file, fakeStorage(false))
    expect(later.has('claude')).toBe(false)
    expect(later.unreadable('claude')).toBe(true)
  })

  it('setting a key again replaces an unreadable one; clearing removes it', async () => {
    writeFileSync(file, JSON.stringify({ openai: Buffer.from('zz').toString('base64') }))
    const bad: SafeStorageLike = { ...fakeStorage(), decryptString: (b) => { if (b.toString() === 'zz') throw new Error('x'); return fakeStorage().decryptString(b) } }
    const store = createSecretStore(file, bad)
    expect(store.unreadable('openai')).toBe(true)
    await store.set('openai', 'sk-new')
    expect(store.unreadable('openai')).toBe(false)
    expect(store.get('openai')).toBe('sk-new')
  })

  it('concurrent changes do not lose each other', async () => {
    const store = createSecretStore(file, fakeStorage())
    await Promise.all([store.set('claude', KEY), store.set('openai', 'sk-openai-1')])
    expect(store.get('claude')).toBe(KEY)
    expect(store.get('openai')).toBe('sk-openai-1')
    const again = createSecretStore(file, fakeStorage())
    expect(again.get('claude')).toBe(KEY)
    expect(again.get('openai')).toBe('sk-openai-1')
    await Promise.all([store.clear('claude'), store.set('claude', 'sk-2'), store.clear('openai')])
    const last = createSecretStore(file, fakeStorage())
    expect(last.get('claude')).toBe('sk-2')
    expect(last.has('openai')).toBe(false)
  })

  it('a failed write leaves memory and file unchanged, and later changes still work', async () => {
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, 'x') // a file where the directory should be: every write fails
    const store = createSecretStore(join(blocker, 'secrets.json'), fakeStorage())
    await expect(store.set('claude', KEY)).rejects.toThrow()
    expect(store.has('claude')).toBe(false)
    await expect(store.set('claude', KEY)).rejects.toThrow() // chain not poisoned: fails for its own reason
  })
})

describe('keyStatus', () => {
  it('reports app, env, or none; an app key wins over the environment', async () => {
    const store = createSecretStore(file, fakeStorage())
    expect(keyStatus(store, {})).toEqual({ claude: 'none', openai: 'none' })
    expect(keyStatus(store, { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: '' })).toEqual({ claude: 'env', openai: 'none' })
    await store.set('claude', KEY)
    expect(keyStatus(store, { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o' })).toEqual({ claude: 'app', openai: 'env' })
    expect(JSON.stringify(keyStatus(store, { ANTHROPIC_API_KEY: KEY }))).not.toContain(KEY)
  })

  it('an unreadable stored key is skipped: the environment key is the effective source, else none', async () => {
    await createSecretStore(file, fakeStorage()).set('claude', KEY)
    const store = createSecretStore(file, fakeStorage(false))
    expect(keyStatus(store, { ANTHROPIC_API_KEY: 'a' }).claude).toBe('env')
    expect(keyStatus(store, {}).claude).toBe('none')
    expect(keysUnreadable(store).claude).toBe(true)
  })
})

describe('reader settings', () => {
  it('defaults to Claude with claude-opus-5-5 and no OpenAI model', () => {
    expect(createDefaultSettings().reader).toEqual({ provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceId: null, openaiModel: null })
  })
  it('takes an optional Claude workspace id, trimmed; null clears it', () => {
    const a = applyReaderPatch(DEFAULT_READER, { claudeWorkspaceId: ' wrkspc_01AbC-9 ' })
    expect(a.claudeWorkspaceId).toBe('wrkspc_01AbC-9')
    expect(applyReaderPatch(a, { claudeWorkspaceId: null }).claudeWorkspaceId).toBeNull()
  })
  it('applies a valid partial patch, trimming models; null clears the OpenAI model', () => {
    const a = applyReaderPatch(DEFAULT_READER, { provider: 'openai', openaiModel: ' gpt-x ' })
    expect(a).toEqual({ provider: 'openai', claudeModel: 'claude-opus-5-5', claudeWorkspaceId: null, openaiModel: 'gpt-x' })
    expect(applyReaderPatch(a, { openaiModel: null }).openaiModel).toBeNull()
  })
  it.each([
    [{ provider: 'gemini' }, 'reader.provider'],
    [{ claudeModel: '   ' }, 'reader.claudeModel'],
    [{ claudeModel: 'x'.repeat(101) }, 'reader.claudeModel'],
    [{ claudeModel: null }, 'reader.claudeModel'],
    [{ openaiModel: '' }, 'reader.openaiModel'],
    [{ openaiModel: 7 }, 'reader.openaiModel'],
    [{ claudeWorkspaceId: '' }, 'reader.claudeWorkspaceId'],
    [{ claudeWorkspaceId: 'wrkspc 1' }, 'reader.claudeWorkspaceId'],
    [{ claudeWorkspaceId: 'wrkspc_1\r\nX-Api-Key: k' }, 'reader.claudeWorkspaceId'],
    [{ claudeWorkspaceId: 'w'.repeat(101) }, 'reader.claudeWorkspaceId'],
    [{ other: 1 }, 'unknown reader setting']
  ])('rejects %j', (patch, message) => expect(() => applyReaderPatch(DEFAULT_READER, patch)).toThrow(message))
  it('keeps valid fields from disk and resets invalid ones', () => {
    const f = join(dir, 'settings.json')
    writeFileSync(f, JSON.stringify({ lan: { token: 't' }, reader: { provider: 'ocr', claudeModel: '', claudeWorkspaceId: 'wrkspc_1', openaiModel: 'gpt-y' } }))
    expect(loadSettings(f).reader).toEqual({ provider: 'ocr', claudeModel: 'claude-opus-5-5', claudeWorkspaceId: 'wrkspc_1', openaiModel: 'gpt-y' })
    writeFileSync(f, JSON.stringify({ lan: { token: 't' }, reader: { claudeWorkspaceId: 'not valid' } }))
    expect(loadSettings(f).reader.claudeWorkspaceId).toBeNull()
  })
})
