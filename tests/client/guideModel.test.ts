import { describe, expect, it } from 'vitest'
import { emptyState } from '@core/model/types'
import type { AppState, Contract } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { guideSteps, isFresh, shouldAutoOpen } from '../../src/client/guide/guideModel'
import { EXPLAINERS, GUIDE } from '../../src/client/guide/guideText'
import { HELP } from '../../src/client/help/helpText'
import { FLIGHT_SETTINGS, OVERLAY_SETTINGS } from './bcaFixtures'

const SETTINGS: PublicSettings = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr', claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask',
  guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
}
const CROP = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
const withContract = (c: Partial<Contract>): AppState => ({ ...emptyState(), contracts: { c1: { origin: 'log', ...c } as Contract } })
/** the log alone adds partial contracts for anyone who has played: those never tick the step */
const logOnly = (): AppState => withContract({ origin: 'log', status: 'abandoned' })
const withHistory = (): AppState => ({ ...emptyState(), history: [{} as never] })

describe('guideSteps', () => {
  it('lists the four steps in order with pcOnly flags and targets', () => {
    const steps = guideSteps(emptyState(), SETTINGS, null)
    expect(steps.map((s) => s.id)).toEqual(['ship', 'log', 'scan', 'contract'])
    expect(steps.map((s) => s.pcOnly)).toEqual([false, true, true, false])
    expect(steps.map((s) => s.target)).toEqual([
      { screen: 'settings', section: 'SHIP' },
      { screen: 'settings', section: 'LOG' },
      { screen: 'settings', section: 'CAPTURE' },
      { screen: 'manifest' }
    ])
    expect(steps.every((s) => !s.done && s.value === null)).toBe(true)
  })

  it('ship: done with a ship name', () => {
    const [ship] = guideSteps({ ...emptyState(), shipName: 'C2 Hercules' }, SETTINGS, null)
    expect(ship).toMatchObject({ done: true, value: 'C2 Hercules' })
  })

  it('log: done only when connected, value is the channel', () => {
    const state = emptyState()
    expect(guideSteps(state, SETTINGS, undefined)[1]).toMatchObject({ done: false, value: null })
    expect(guideSteps(state, SETTINGS, { connected: false, path: null })[1].done).toBe(false)
    expect(guideSteps(state, SETTINGS, { connected: true, path: 'x' })[1]).toMatchObject({ done: true, value: 'LIVE' })
  })

  it('scan: done when a crop is set; value stays null', () => {
    const s = guideSteps(emptyState(), { ...SETTINGS, capture: { ...SETTINGS.capture, crop: CROP } }, null)[2]
    expect(s).toMatchObject({ done: true, value: null })
  })

  it('contract: done with a scanned or typed contract (bound to the log or not) or a history run, not a log-only one', () => {
    expect(guideSteps(withContract({ origin: 'user' }), SETTINGS, null)[3].done).toBe(true)
    expect(guideSteps(withContract({ origin: 'log', boundFrom: 'scan-1' }), SETTINGS, null)[3].done).toBe(true)
    expect(guideSteps(logOnly(), SETTINGS, null)[3].done).toBe(false)
    // log-created contract (accepted in game), then scanned: the scan's field edits stamp a non-log provenance
    const stamped = (origin: 'log' | 'user' | 'reader'): AppState =>
      withContract({ origin: 'log', provenance: { reward: { origin, at: 'x' } } as Contract['provenance'] })
    expect(guideSteps(stamped('log'), SETTINGS, null)[3].done).toBe(false)
    expect(guideSteps(stamped('user'), SETTINGS, null)[3].done).toBe(true)
    expect(guideSteps(withContract({ origin: 'log', status: 'active' }), SETTINGS, null)[3].done).toBe(false)
    expect(guideSteps(withHistory(), SETTINGS, null)[3].done).toBe(true)
    expect(guideSteps(emptyState(), SETTINGS, null)[3].done).toBe(false)
  })
})

describe('isFresh / shouldAutoOpen', () => {
  it('is fresh with no ship and no history; contracts do not count (the log adds them within seconds)', () => {
    expect(isFresh(emptyState())).toBe(true)
    expect(isFresh({ ...emptyState(), shipName: 'X' })).toBe(false)
    expect(isFresh(logOnly())).toBe(true)
    expect(isFresh(withContract({ origin: 'user' }))).toBe(true)
    expect(isFresh(withHistory())).toBe(false)
  })

  it('auto-opens only for fresh state with the guide not shown', () => {
    expect(shouldAutoOpen(null, SETTINGS)).toBe(false)
    expect(shouldAutoOpen(emptyState(), null)).toBe(false)
    expect(shouldAutoOpen(emptyState(), { ...SETTINGS, guideShown: true })).toBe(false)
    expect(shouldAutoOpen(emptyState(), SETTINGS)).toBe(true)
    expect(shouldAutoOpen({ ...emptyState(), shipName: 'X' }, SETTINGS)).toBe(false)
  })
})

describe('guide copy', () => {
  it('formats the count and interpolates the hotkey', () => {
    expect(GUIDE.done(2, 4)).toBe('2 OF 4 DONE')
    expect(GUIDE.steps.contract.text('Ctrl+Shift+F9')).toContain('Ctrl+Shift+F9')
  })

  it('explainer terms all exist in the help catalog', () => {
    for (const e of Object.values(EXPLAINERS)) for (const t of e.terms) expect(Object.keys(HELP)).toContain(t.help)
  })

  it('never says tablet or optional', () => {
    const copy = JSON.stringify([GUIDE, EXPLAINERS, ...Object.values(GUIDE.steps).map((s) => s.text('K'))])
    expect(copy).not.toMatch(/tablet|optional/i)
  })
})
