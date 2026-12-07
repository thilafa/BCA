import { describe, expect, it } from 'vitest'
import { MODULES, VIEW_IDS, initialView, keyLight, keyWithReadQueue, loadNav, saveNav, viewLabel, type NavMemory } from '../../src/client/nav/nav'
import { VIEW_IDS as SHARED_VIEW_IDS } from '@shared/nav'

const KEY = 'bca.nav.v1'

/** a Map-backed Storage, so tests never touch the real localStorage */
function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v))
  }
}

function throwingStorage(): Storage {
  const s = memoryStorage()
  s.getItem = () => {
    throw new Error('SecurityError')
  }
  s.setItem = () => {
    throw new Error('QuotaExceededError')
  }
  return s
}

const EMPTY: NavMemory = { current: null, hudContext: null, lastCargo: null, lastModule: null }

describe('view ids and modules', () => {
  it('re-exports the shared view ids', () => {
    expect(VIEW_IDS).toBe(SHARED_VIEW_IDS)
    expect(VIEW_IDS).toEqual(['home', 'cargo/manifest', 'cargo/route', 'cargo/hold', 'hud', 'settings', 'connections'])
  })

  it('lists CARGO with its three views and HUD with SHIP and ON FOOT', () => {
    expect(MODULES.map((m) => [m.id, m.label, m.views.map((v) => [v.id, v.label])])).toEqual([
      ['cargo', 'CARGO', [['cargo/manifest', 'MANIFEST'], ['cargo/route', 'ROUTE'], ['cargo/hold', 'HOLD']]],
      ['hud', 'HUD', [['hud', 'SHIP'], ['hud', 'ON FOOT']]]
    ])
  })
})

describe('loadNav / saveNav', () => {
  it('round-trips the memory under one key', () => {
    const storage = memoryStorage()
    const m: NavMemory = { current: 'cargo/route', hudContext: 'foot', lastCargo: 'cargo/hold', lastModule: 'cargo/route' }
    saveNav(m, storage)
    expect(storage.length).toBe(1)
    expect(JSON.parse(storage.getItem(KEY) ?? '')).toEqual(m)
    expect(loadNav(storage)).toEqual(m)
  })

  it('returns an empty memory when nothing is stored', () => {
    expect(loadNav(memoryStorage())).toEqual(EMPTY)
  })

  it('returns an empty memory when storage throws on get', () => {
    expect(loadNav(throwingStorage())).toEqual(EMPTY)
  })

  it('does not throw when storage throws on set', () => {
    expect(() => saveNav({ ...EMPTY, current: 'home' }, throwingStorage())).not.toThrow()
  })

  it('works without storage at all', () => {
    expect(loadNav(null)).toEqual(EMPTY)
    expect(() => saveNav(EMPTY, null)).not.toThrow()
  })

  it('returns an empty memory for garbage JSON', () => {
    for (const raw of ['{not json', 'null', '42', '"home"', '[]']) {
      const storage = memoryStorage()
      storage.setItem(KEY, raw)
      expect(loadNav(storage)).toEqual(EMPTY)
    }
  })

  it('drops an unknown view id and keeps the other fields', () => {
    const storage = memoryStorage()
    storage.setItem(KEY, JSON.stringify({ current: 'flight', start: 'cargo/route', hudContext: 'ship', lastCargo: 'hud' }))
    expect(loadNav(storage)).toEqual({ current: null, hudContext: 'ship', lastCargo: null, lastModule: null })
  })

  it('ignores a start view stored by an older version: there is no start view any more', () => {
    const storage = memoryStorage()
    storage.setItem(KEY, JSON.stringify({ current: 'home', start: 'hud', hudContext: null, lastCargo: null, lastModule: 'cargo/hold' }))
    const m = loadNav(storage)
    expect(m).toEqual({ ...EMPTY, current: 'home', lastModule: 'cargo/hold' })
    expect(m).not.toHaveProperty('start')
    expect(initialView(m)).toBe('cargo/hold')
  })

  it('drops an unknown hud context and non-string values', () => {
    const storage = memoryStorage()
    storage.setItem(KEY, JSON.stringify({ current: 3, start: {}, hudContext: 'space', lastCargo: 'cargo/manifest' }))
    expect(loadNav(storage)).toEqual({ ...EMPTY, lastCargo: 'cargo/manifest' })
  })

  it('does not accept a cargo view that is not a cargo view as the last cargo view', () => {
    const storage = memoryStorage()
    storage.setItem(KEY, JSON.stringify({ lastCargo: 'settings' }))
    expect(loadNav(storage).lastCargo).toBeNull()
  })

  it('accepts only a module view (a CARGO view or the HUD) as the last module view', () => {
    for (const [stored, read] of [['cargo/route', 'cargo/route'], ['hud', 'hud'], ['settings', null], ['home', null], ['connections', null], ['flight', null]]) {
      const storage = memoryStorage()
      storage.setItem(KEY, JSON.stringify({ lastModule: stored }))
      expect(loadNav(storage).lastModule).toBe(read)
    }
  })
})

describe('initialView', () => {
  it('opens the last module view this screen showed: a reload comes back to it', () => {
    expect(initialView({ ...EMPTY, current: 'cargo/route' })).toBe('cargo/route')
    expect(initialView({ ...EMPTY, current: 'hud', hudContext: 'foot' })).toBe('hud')
    expect(initialView({ ...EMPTY, current: 'cargo/manifest' })).toBe('cargo/manifest')
  })

  it('opens the last module view even after Home, Settings or Connections were shown since (owner)', () => {
    expect(initialView({ ...EMPTY, current: 'settings', lastModule: 'cargo/route' })).toBe('cargo/route')
    expect(initialView({ ...EMPTY, current: 'connections', lastModule: 'hud' })).toBe('hud')
    expect(initialView({ ...EMPTY, current: 'home', lastModule: 'cargo/hold' })).toBe('cargo/hold')
  })

  it('never restores Home, Settings or Connections as the last view: without a module view shown, home', () => {
    expect(initialView({ ...EMPTY, current: 'settings' })).toBe('home')
    expect(initialView({ ...EMPTY, current: 'connections' })).toBe('home')
    expect(initialView({ ...EMPTY, current: 'home' })).toBe('home')
  })

  it('opens home the first time', () => {
    expect(initialView(EMPTY)).toBe('home')
  })
})

describe('viewLabel', () => {
  it('names module views MODULE › VIEW and the rest by name', () => {
    expect(viewLabel('cargo/manifest', null)).toBe('CARGO › MANIFEST')
    expect(viewLabel('cargo/route', null)).toBe('CARGO › ROUTE')
    expect(viewLabel('cargo/hold', 'ship')).toBe('CARGO › HOLD')
    expect(viewLabel('hud', 'ship')).toBe('HUD › SHIP')
    expect(viewLabel('hud', 'foot')).toBe('HUD › ON FOOT')
    expect(viewLabel('hud', null)).toBe('HUD › SHIP')
    expect(viewLabel('home', null)).toBe('HOME')
    expect(viewLabel('settings', null)).toBe('SETTINGS')
    expect(viewLabel('connections', 'foot')).toBe('CONNECTIONS')
  })
})

describe('keyLight', () => {
  const OK = {
    connected: true,
    logOk: true,
    stateError: false,
    telemetry: null,
    telemetryOn: false,
    updateReady: false,
    warnings: 0,
    offGrid: false
  } as const

  it('is ok when everything is fine', () => {
    expect(keyLight(OK)).toBe('ok')
    expect(keyLight({ ...OK, telemetryOn: true, telemetry: 'connected' })).toBe('ok')
  })

  it('is ok while the log status is not known yet', () => {
    expect(keyLight({ ...OK, logOk: null })).toBe('ok')
  })

  it('is down when the PC is not reachable', () => {
    expect(keyLight({ ...OK, connected: false })).toBe('down')
  })

  it('is down when the log is not readable', () => {
    expect(keyLight({ ...OK, logOk: false })).toBe('down')
  })

  it('is down when state is not being saved', () => {
    expect(keyLight({ ...OK, stateError: true })).toBe('down')
  })

  it('is down over any attention', () => {
    expect(keyLight({ ...OK, connected: false, updateReady: true, warnings: 2, offGrid: true })).toBe('down')
  })

  it('needs attention when telemetry is on and not connected', () => {
    for (const telemetry of ['off', 'waiting', 'schema-mismatch', 'error', null] as const) {
      expect(keyLight({ ...OK, telemetryOn: true, telemetry })).toBe('attention')
    }
  })

  it('ignores telemetry while it is off', () => {
    expect(keyLight({ ...OK, telemetryOn: false, telemetry: 'error' })).toBe('ok')
  })

  it('needs attention when an update is ready', () => {
    expect(keyLight({ ...OK, updateReady: true })).toBe('attention')
  })

  it('needs attention when there are startup warnings', () => {
    expect(keyLight({ ...OK, warnings: 1 })).toBe('attention')
  })

  it('needs attention when cargo is off the grid', () => {
    expect(keyLight({ ...OK, offGrid: true })).toBe('attention')
  })

  // the top band's amber read queue chip (main, spec 2026-12-05 §3) moved to the menu; the key carries its attention,
  // and blinks while a read is in progress (owner ruling 2026-12-07). The key itself applies the queue's line
  it('a read queue notice (READ QUEUE FULL, a failed capture) turns a green key amber, steady; red stays red', () => {
    expect(keyWithReadQueue('ok', 'READ QUEUE FULL')).toEqual({ light: 'attention', reading: null })
    expect(keyWithReadQueue('ok', 'STAR CITIZEN WINDOW NOT FOUND')).toEqual({ light: 'attention', reading: null })
    expect(keyWithReadQueue('down', 'READ QUEUE FULL')).toEqual({ light: 'down', reading: null })
  })

  it('reading keeps the colour of the key and says what it reads; idle changes nothing', () => {
    expect(keyWithReadQueue('ok', 'READING 1/3')).toEqual({ light: 'ok', reading: 'Reading 1 of 3' })
    expect(keyWithReadQueue('ok', 'CAPTURED · READING 1/1')).toEqual({ light: 'ok', reading: 'Reading 1 of 1' })
    expect(keyWithReadQueue('attention', 'READING 1/2')).toEqual({ light: 'attention', reading: 'Reading 1 of 2' })
    expect(keyWithReadQueue('ok', null)).toEqual({ light: 'ok', reading: null })
    expect(keyWithReadQueue('down', null)).toEqual({ light: 'down', reading: null })
  })
})
