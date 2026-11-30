import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyState } from '../../src/core/model/types'
import { DEFAULT_COSTS } from '../../src/core/plan/travel'
import { debouncedSaver, loadState, saveState, UnreadableFileError } from '../../src/main/persistence'
import { DEFAULT_SETTINGS, applyCostsPatch, createDefaultSettings, loadSettings, openSettings, saveSettings } from '../../src/main/settings'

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

  it('round-trips the log warnings DISMISS cutoff; a file without it loads, a malformed one is dropped alone', async () => {
    const file = join(dir, 'state.json')
    const s = { ...emptyState(), parseWarningsDismissedAt: '2026-11-30T05:20:00.000Z' }
    await saveState(file, s)
    expect(loadState(file)).toEqual(s)
    expect(loadState(file).parseWarningsDismissedAt).toBe('2026-11-30T05:20:00.000Z')
    writeFileSync(file, JSON.stringify({ ...emptyState(), shipName: 'X' }))
    const old = loadState(file)
    expect(old.shipName).toBe('X')
    expect(old.parseWarningsDismissedAt).toBeUndefined()
    for (const bad of [42, 'not a time']) {
      writeFileSync(file, JSON.stringify({ ...emptyState(), shipName: 'Y', parseWarningsDismissedAt: bad }))
      const loaded = loadState(file)
      expect(loaded.shipName).toBe('Y')
      expect(loaded.parseWarningsDismissedAt).toBeUndefined()
      expect(existsSync(file + '.bad')).toBe(false)
    }
  })

  it('round-trips removedContracts; a malformed value is dropped alone, non-string entries filtered', async () => {
    const file = join(dir, 'state.json')
    const s = { ...emptyState(), removedContracts: ['a', 'b'] }
    await saveState(file, s)
    expect(loadState(file).removedContracts).toEqual(['a', 'b'])
    writeFileSync(file, JSON.stringify({ ...emptyState(), shipName: 'X' }))
    expect(loadState(file).removedContracts).toBeUndefined()
    for (const bad of ['x', [1], []]) {
      writeFileSync(file, JSON.stringify({ ...emptyState(), shipName: 'Y', removedContracts: bad }))
      const loaded = loadState(file)
      expect(loaded.shipName).toBe('Y')
      expect(loaded.removedContracts).toBeUndefined()
      expect(existsSync(file + '.bad')).toBe(false)
    }
    writeFileSync(file, JSON.stringify({ ...emptyState(), removedContracts: ['a', 1, 'b'] }))
    expect(loadState(file).removedContracts).toEqual(['a', 'b'])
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
    writeFileSync(file, JSON.stringify({ ...emptyState(), version: 5 }))
    expect(loadState(file)).toEqual(emptyState())
    expect(existsSync(file + '.bad')).toBe(true)
    const { contracts: _c, ...partial } = emptyState()
    writeFileSync(file, JSON.stringify(partial))
    expect(loadState(file)).toEqual(emptyState())
  })

  it('migrates a v1 state to v2 without quarantine', () => {
    const file = join(dir, 'state.json')
    const { boxPlacements: _p, boxPins: _q, ...v1 } = { ...emptyState(), aboard: { o1: 4 }, shipName: 'X' }
    writeFileSync(file, JSON.stringify({ ...v1, version: 1 }))
    const now = '2026-11-27T10:00:00.000Z'
    // Polish 4: an older file starts a run as of now (no active contract)
    // Polish 4: no active contract, no run
    expect(loadState(file, now)).toEqual({ ...emptyState(), aboard: { o1: 4 }, shipName: 'X' })
    expect(existsSync(file + '.bad')).toBe(false)
    expect(existsSync(file)).toBe(true)
  })

  it('round-trips placements; a malformed entry is dropped alone with a warning, not the whole state', async () => {
    const file = join(dir, 'state.json')
    const p = { boxId: 'o#0', bayId: 'b', x: 0, y: 0, z: 0, w: 1, l: 1, h: 1, rotated: false }
    const s = { ...emptyState(), aboard: { o: 2 }, boxPlacements: { 'o#0': p }, boxPins: { 'o#1': { ...p, boxId: 'o#1' } } }
    await saveState(file, s)
    expect(loadState(file)).toEqual(s)
    writeFileSync(file, JSON.stringify({ ...s, boxPins: { 'o#1': { boxId: 'o#1' }, 'o#2': { ...p, boxId: 'o#2' } } }))
    const loaded = loadState(file)
    expect(loaded.aboard).toEqual({ o: 2 })
    expect(loaded.boxPlacements).toEqual({ 'o#0': p })
    expect(loaded.boxPins).toEqual({ 'o#2': { ...p, boxId: 'o#2' } })
    expect(loaded.parseWarnings).toEqual([{ line: 'PLACEMENTS DROPPED: 1 malformed saved entry', at: expect.any(String) }])
    expect(existsSync(file + '.bad')).toBe(false)
  })

  it('a v2 file without the placement maps defaults them; keys, coordinates and sizes are validated per entry', () => {
    const file = join(dir, 'state.json')
    const { boxPlacements: _p, boxPins: _q, ...bare } = emptyState()
    writeFileSync(file, JSON.stringify(bare))
    expect(loadState(file)).toEqual(emptyState())
    expect(existsSync(file + '.bad')).toBe(false)
    const p = { boxId: 'o#0', bayId: 'b', x: 0, y: 0, z: 0, w: 1, l: 1, h: 1, rotated: false }
    for (const bad of [{ 'other#0': p }, { 'o#0': { ...p, x: -1 } }, { 'o#0': { ...p, y: 0.5 } }, { 'o#0': { ...p, w: 0 } }, 5, [p]]) {
      writeFileSync(file, JSON.stringify({ ...emptyState(), shipName: 'kept', boxPins: bad }))
      const loaded = loadState(file)
      expect(loaded.shipName).toBe('kept')
      expect(loaded.boxPins).toEqual({})
      expect(loaded.parseWarnings).toHaveLength(1)
      expect(existsSync(file + '.bad')).toBe(false)
    }
  })

  it('a malformed state that cannot be moved aside throws and is left in place (never saved over)', () => {
    const file = join(dir, 'state.json')
    writeFileSync(file, '{not json')
    mkdirSync(join(file + '.bad', 'occupied'), { recursive: true }) // the rename onto .bad fails
    expect(() => loadState(file)).toThrow(/could not be moved aside/)
    expect(readFileSync(file, 'utf8')).toBe('{not json')
  })

  it('missing second key counts as corrupt; bad location type too', () => {
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify({ ...emptyState(), parseWarnings: {} }))
    expect(loadState(file)).toEqual(emptyState())
    writeFileSync(file, JSON.stringify({ ...emptyState(), shipName: 5 }))
    expect(loadState(file)).toEqual(emptyState())
  })

  it('an unreadable state file (not missing) throws and is left untouched', () => {
    const file = join(dir, 'state.json')
    mkdirSync(file)
    expect(() => loadState(file)).toThrow(UnreadableFileError)
    expect(statSync(file).isDirectory()).toBe(true)
    expect(existsSync(file + '.bad')).toBe(false)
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

  it('updates default to on; a file may turn them off, and a bad value falls back', () => {
    const file = join(dir, 'settings.json')
    expect(loadSettings(file).updates).toEqual({ enabled: true })
    writeFileSync(file, JSON.stringify({ updates: { enabled: false } }))
    expect(loadSettings(file).updates).toEqual({ enabled: false })
    writeFileSync(file, JSON.stringify({ updates: { enabled: 'no' } }))
    expect(loadSettings(file).updates).toEqual({ enabled: true })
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

  it('a new file gets a six-digit pairing code, persisted and stable across loads', () => {
    const file = join(dir, 'settings.json')
    const code = loadSettings(file).lan.code
    expect(code).toMatch(/^\d{6}$/)
    expect(JSON.parse(readFileSync(file, 'utf8')).lan.code).toBe(code)
    expect(loadSettings(file).lan.code).toBe(code)
    expect(DEFAULT_SETTINGS.lan.code).toBe('')
  })

  it('a file from before pairing codes keeps its token (paired tablets stay paired) and gets a code, saved at once', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ lan: { enabled: true, port: 4787, token: 'old-long-token', https: true } }))
    const s = loadSettings(file)
    expect(s.lan.token).toBe('old-long-token')
    expect(s.lan.code).toMatch(/^\d{6}$/)
    expect(JSON.parse(readFileSync(file, 'utf8')).lan).toMatchObject({ token: 'old-long-token', code: s.lan.code })
    // an invalid stored code is replaced the same way
    writeFileSync(file, JSON.stringify({ lan: { token: 'old-long-token', code: '12ab56' } }))
    expect(loadSettings(file).lan.code).toMatch(/^\d{6}$/)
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

  it('an unreadable settings file is left untouched and gets no new token', () => {
    const file = join(dir, 'settings.json')
    mkdirSync(file) // reading a directory fails with EISDIR, not ENOENT
    expect(() => loadSettings(file)).toThrow(UnreadableFileError)
    const opened = openSettings(file)
    expect(opened.writable).toBe(false)
    expect(opened.error).toMatch(/^SETTINGS NOT SAVED: settings.json could not be read/)
    expect(opened.settings.lan.token).toBe('')
    expect(opened.settings.lan.code).toBe('')
    expect(statSync(file).isDirectory()).toBe(true)
    expect(existsSync(file + '.bad')).toBe(false)
    expect(openSettings(join(dir, 'fresh.json'))).toMatchObject({ writable: true, error: null })
  })

  it('unwritable settings location does not crash loading', () => {
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, 'x')
    expect(loadSettings(join(blocker, 'settings.json')).lan.token).toHaveLength(24)
  })
})

describe('applyCostsPatch', () => {
  it('merges known fields and ignores unknown keys', () => {
    expect(applyCostsPatch(DEFAULT_COSTS, { stopCostGm: 40, nearFullPct: 0.75, bogus: 1 })).toEqual({
      ...DEFAULT_COSTS,
      stopCostGm: 40,
      nearFullPct: 0.75
    })
  })

  it('does not mutate the current costs', () => {
    const current = { ...DEFAULT_COSTS }
    applyCostsPatch(current, { gateHopGm: 0 })
    expect(current).toEqual(DEFAULT_COSTS)
  })

  it.each([
    [{ stopCostGm: -1 }, 'stopCostGm'],
    [{ cityExtraGm: Number.NaN }, 'cityExtraGm'],
    [{ gateHopGm: Number.POSITIVE_INFINITY }, 'gateHopGm'],
    [{ noElevatorExtraGm: '5' }, 'noElevatorExtraGm'],
    [{ nearFullPct: 1.2 }, 'nearFullPct'],
    [{ nearEmptyPct: -0.1 }, 'nearEmptyPct']
  ])('rejects %o', (patch, key) => {
    expect(() => applyCostsPatch(DEFAULT_COSTS, patch)).toThrow(key)
  })
})

describe('debouncedSaver', () => {
  it('coalesces schedules into one save after the delay', async () => {
    vi.useFakeTimers()
    try {
      const save = vi.fn(async () => {})
      const saver = debouncedSaver(save, 250)
      saver.schedule()
      await vi.advanceTimersByTimeAsync(200)
      saver.schedule()
      await vi.advanceTimersByTimeAsync(200)
      expect(save).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(50)
      expect(save).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('flush saves immediately and cancels the pending save', async () => {
    vi.useFakeTimers()
    try {
      const save = vi.fn(async () => {})
      const saver = debouncedSaver(save, 250)
      saver.schedule()
      await saver.flush()
      expect(save).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(500)
      expect(save).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a failed scheduled save is reported, not thrown', async () => {
    vi.useFakeTimers()
    try {
      const onError = vi.fn()
      const saver = debouncedSaver(() => Promise.reject(new Error('disk full')), 250, onError)
      saver.schedule()
      await vi.advanceTimersByTimeAsync(250)
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'disk full' }))
    } finally {
      vi.useRealTimers()
    }
  })
})
