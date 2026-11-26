import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSecretStore, ENCRYPTION_UNAVAILABLE, keyStatus, type SafeStorageLike } from '../../src/main/secrets'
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

  it('a corrupt secrets file reads as empty, and an undecryptable blob reads as no key', async () => {
    writeFileSync(file, '{not json')
    expect(createSecretStore(file, fakeStorage()).has('claude')).toBe(false)
    const throwing: SafeStorageLike = { ...fakeStorage(), decryptString: () => { throw new Error('bad blob') } }
    writeFileSync(file, JSON.stringify({ claude: Buffer.from('zz').toString('base64') }))
    const store = createSecretStore(file, throwing)
    expect(store.has('claude')).toBe(true)
    expect(store.get('claude')).toBeNull()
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
})

describe('reader settings', () => {
  it('defaults to Claude with claude-opus-5-5 and no OpenAI model', () => {
    expect(createDefaultSettings().reader).toEqual({ provider: 'claude', claudeModel: 'claude-opus-5-5', openaiModel: null })
  })
  it('applies a valid partial patch, trimming models; null clears the OpenAI model', () => {
    const a = applyReaderPatch(DEFAULT_READER, { provider: 'openai', openaiModel: ' gpt-x ' })
    expect(a).toEqual({ provider: 'openai', claudeModel: 'claude-opus-5-5', openaiModel: 'gpt-x' })
    expect(applyReaderPatch(a, { openaiModel: null }).openaiModel).toBeNull()
  })
  it.each([
    [{ provider: 'gemini' }, 'reader.provider'],
    [{ claudeModel: '   ' }, 'reader.claudeModel'],
    [{ claudeModel: 'x'.repeat(101) }, 'reader.claudeModel'],
    [{ claudeModel: null }, 'reader.claudeModel'],
    [{ openaiModel: '' }, 'reader.openaiModel'],
    [{ openaiModel: 7 }, 'reader.openaiModel'],
    [{ other: 1 }, 'unknown reader setting']
  ])('rejects %j', (patch, message) => expect(() => applyReaderPatch(DEFAULT_READER, patch)).toThrow(message))
  it('keeps valid fields from disk and resets invalid ones', () => {
    const f = join(dir, 'settings.json')
    writeFileSync(f, JSON.stringify({ lan: { token: 't' }, reader: { provider: 'ocr', claudeModel: '', openaiModel: 'gpt-y' } }))
    expect(loadSettings(f).reader).toEqual({ provider: 'ocr', claudeModel: 'claude-opus-5-5', openaiModel: 'gpt-y' })
  })
})
