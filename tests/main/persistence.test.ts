import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyState } from '../../src/core/model/types'
import { DEFAULT_COSTS } from '../../src/core/plan/travel'
import { loadState, saveState } from '../../src/main/persistence'
import { DEFAULT_SETTINGS, createDefaultSettings, loadSettings, saveSettings } from '../../src/main/settings'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-persist-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('state persistence', () => {
  it('round-trips state', async () => {
    const file = join(dir, 'sub', 'state.json')
    const s = { ...emptyState(), currentLocation: 'Port Olisar', aboard: { o1: 4 } }
    await saveState(file, s)
    expect(loadState(file)).toEqual(s)
    expect(existsSync(file + '.tmp')).toBe(false)
  })

  it('missing file → empty state without creating anything', () => {
    const file = join(dir, 'state.json')
    expect(loadState(file)).toEqual(emptyState())
    expect(existsSync(file)).toBe(false)
  })

  it('corrupt file → empty state and .bad backup (older .bad overwritten)', () => {
    const file = join(dir, 'state.json')
    writeFileSync(file + '.bad', 'old')
    writeFileSync(file, '{not json')
    expect(loadState(file)).toEqual(emptyState())
    expect(existsSync(file)).toBe(false)
    expect(readFileSync(file + '.bad', 'utf8')).toBe('{not json')
  })

  it('wrong version or missing keys counts as corrupt', () => {
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify({ ...emptyState(), version: 2 }))
    expect(loadState(file)).toEqual(emptyState())
    expect(existsSync(file + '.bad')).toBe(true)
    const { contracts: _c, ...partial } = emptyState()
    writeFileSync(file, JSON.stringify(partial))
    expect(loadState(file)).toEqual(emptyState())
  })

  it('missing second key counts as corrupt; bad location type too', () => {
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify({ ...emptyState(), parseWarnings: {} }))
    expect(loadState(file)).toEqual(emptyState())
    writeFileSync(file, JSON.stringify({ ...emptyState(), shipName: 5 }))
    expect(loadState(file)).toEqual(emptyState())
  })

  it('a rejected save does not break later saves', async () => {
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, 'x')
    const bad = join(blocker, 'state.json')
    await expect(saveState(bad, emptyState())).rejects.toThrow()
    rmSync(blocker)
    await saveState(bad, { ...emptyState(), shipName: 'ok' })
    expect(loadState(bad).shipName).toBe('ok')
  })

  it('concurrent saves do not interleave; last call wins', async () => {
    const file = join(dir, 'state.json')
    const a = { ...emptyState(), shipName: 'A' }
    const b = { ...emptyState(), shipName: 'B' }
    const c = { ...emptyState(), shipName: 'C' }
    await Promise.all([saveState(file, a), saveState(file, b), saveState(file, c)])
    expect(loadState(file).shipName).toBe('C')
  })
})

describe('settings', () => {
  it('missing file → defaults with a generated, persisted token', () => {
    const file = join(dir, 'settings.json')
    const s = loadSettings(file)
    expect(s.logPath).toBeNull()
    expect(s.channel).toBe('LIVE')
    expect(s.costs).toEqual(DEFAULT_COSTS)
    expect(s.lan.enabled).toBe(false)
    expect(s.lan.port).toBe(4787)
    expect(s.lan.token).toMatch(/^[A-Za-z0-9_-]{24}$/)
    expect(existsSync(file)).toBe(true)
  })

  it('token generated once and stable across loads', () => {
    const file = join(dir, 'settings.json')
    const t1 = loadSettings(file).lan.token
    expect(loadSettings(file).lan.token).toBe(t1)
  })

  it('merges partial files over defaults and drops unknown keys', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ channel: 'PTU', costs: { stopCostGm: 99, bogus: 1 }, lan: { enabled: true }, extra: 1 }))
    const s = loadSettings(file)
    expect(s.channel).toBe('PTU')
    expect(s.costs).toEqual({ ...DEFAULT_COSTS, stopCostGm: 99 })
    expect(s.lan.enabled).toBe(true)
    expect(s.lan.port).toBe(4787)
    expect(s.lan.token).toHaveLength(24)
    expect(s).not.toHaveProperty('extra')
  })

  it('invalid JSON → defaults with new persisted token and .bad file', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, 'nope')
    const s = loadSettings(file)
    expect(s.lan.token).toHaveLength(24)
    expect(readFileSync(file + '.bad', 'utf8')).toBe('nope')
    expect(loadSettings(file).lan.token).toBe(s.lan.token)
  })

  it('saveSettings round-trips; defaults are not shared or tokenized', async () => {
    const file = join(dir, 'settings.json')
    const s = { ...createDefaultSettings(), logPath: 'C:/x/Game.log' }
    await saveSettings(file, s)
    expect(loadSettings(file)).toEqual(s)
    expect(DEFAULT_SETTINGS.lan.token).toBe('')
    expect(createDefaultSettings().lan.token).not.toBe(createDefaultSettings().lan.token)
    expect(createDefaultSettings().costs).not.toBe(DEFAULT_COSTS)
  })

  it('non-object JSON is quarantined and replaced', () => {
    for (const text of ['[]', 'null', '42', '"x"']) {
      const file = join(dir, 'settings.json')
      writeFileSync(file, text)
      const s = loadSettings(file)
      expect(readFileSync(file + '.bad', 'utf8')).toBe(text)
      expect(loadSettings(file).lan.token).toBe(s.lan.token)
    }
  })

  it('backfills an empty or missing token and rewrites the file', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ lan: { enabled: true, token: '' } }))
    const s = loadSettings(file)
    expect(s.lan.token).toHaveLength(24)
    expect(JSON.parse(readFileSync(file, 'utf8')).lan.token).toBe(s.lan.token)
    writeFileSync(file, JSON.stringify({ channel: 'EPTU' }))
    const t = loadSettings(file)
    expect(JSON.parse(readFileSync(file, 'utf8')).lan.token).toBe(t.lan.token)
  })

  it('invalid values fall back per key', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(
      file,
      JSON.stringify({ costs: { stopCostGm: -1, nearFullPct: 2, gateHopGm: 70 }, lan: { port: 70000, token: 'abc' } })
    )
    const s = loadSettings(file)
    expect(s.costs).toEqual({ ...DEFAULT_COSTS, gateHopGm: 70 })
    expect(s.lan.port).toBe(4787)
    expect(s.lan.token).toBe('abc')
  })

  it('unwritable settings location does not crash loading', () => {
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, 'x')
    expect(loadSettings(join(blocker, 'settings.json')).lan.token).toHaveLength(24)
  })
})
